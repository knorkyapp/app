//! The sync controller: turning sync on and off, and the status the UI shows.
//!
//! Sync is on exactly while the CRUD triggers are installed (`triggers.rs`):
//! they are what queues local writes for upload, and they survive a restart,
//! so a device that signed in last time resumes at launch. The controller
//! owns the transitions between on and off —
//!
//! - **first sign-in** ([`SyncController::prepare`], then
//!   [`SyncController::enable`] with the user's [`FirstRunChoice`]),
//! - **launch** ([`SyncController::resume`]),
//! - **sign-out** ([`SyncController::disable`]),
//! - **resync from the server** ([`SyncController::reset`]),
//! - **rebuilding the database** while signed in ([`SyncController::rebuild`])
//!
//! — and while connected, a background task turns the SDK's status stream
//! into a [`SyncStatusView`] and emits it through [`SyncEvents`].
//!
//! Nothing the upload queue holds is ever dropped silently: sign-out, reset
//! and rebuild refuse while changes are waiting ([`DisableError::Pending`]),
//! and when forced they copy each waiting change into `sync_rejections`
//! (code `0`) before PowerSync's own state is cleared — except that a reset
//! queues a waiting insert again instead, since the server never had it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use powersync::{CrudEntry, PowerSyncDatabase, UpdateType};
use rusqlite::Connection;
use serde::Serialize;
use tokio::sync::Notify;
use tokio::task::JoinHandle;

use super::connector::Turns;
use super::diagnostics::{self, CredentialsLog, StreamDetails, SyncDiagnostics};
use super::http::{Api, ApiError, ChangeRecord, PROTOCOL};
use super::queue::{clear_server_state, counts, keep_pending, pending_entries, NOT_SENT};
pub use super::status::{status_view, StatusSnapshot, StatusTracker, SyncState, SyncStatusView};
use super::{backfill, rejections, task_numbers, triggers};
use crate::auth::access::AccessTokenSource;
use crate::auth::session::{sync_target, Session};
use crate::db::with_savepoint;
use crate::db_handle::AppDb;

/// Emitted with a [`SyncStatusView`] whenever the visible status changes.
pub const STATUS_EVENT: &str = crate::identity::SYNC_STATUS_EVENT;
/// Emitted when a sync stream's `last_synced_at` moves: another device's
/// changes have landed and the frontend should reload.
pub const APPLIED_EVENT: &str = crate::identity::SYNC_APPLIED_EVENT;

/// The watcher re-evaluates at least this often, so "stuck" appears on time
/// even when the SDK reports nothing new.
const TICK: Duration = Duration::from_secs(30);

const SIGNED_OUT_REASON: &str = "not uploaded before signing out";
const RESYNC_REASON: &str =
    "not uploaded before resyncing — the server's copy replaces this change";
/// A waiting insert whose row is no longer here: nothing to queue again.
const LOST_INSERT_REASON: &str = "not uploaded — kept here";
const REBUILD_REASON: &str = "discarded when rebuilding the database";

const SAVEPOINT: &str = "sync_controller";

/// How a status or error message that needs "Resync from the server" starts.
pub const NEEDS_RESYNC: &str = "RESYNC_NEEDED";
/// How an error starts that refuses to connect another account's sync.
pub const SWITCHED: &str = "SWITCHED";
const REBUILT_BUT_SYNCED: &str = "the rebuilt database could not forget the server's state";

/// What the database part of a rebuild came to.
enum Rebuilt {
    Done,
    Pending(i64),
    /// The tables were dropped but PowerSync's state could not be cleared.
    NeedsResync(String),
}

// ---- the public shapes ----

/// What the first-sign-in flow needs to decide whether to ask the user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prepared {
    /// Triggers are installed: this device already syncs, just connect.
    pub already_enabled: bool,
    /// Synced rows on this device, not counting the lone untouched default
    /// workspace a fresh install creates by itself (`backfill::local_row_count`).
    pub local_rows: i64,
    /// The account sync is on for here, when it is not the one signed in:
    /// its rows and queue must not become this account's. Only discarding
    /// them, or cancelling, is on offer then.
    pub switched_from: Option<String>,
    /// Whether the account already holds data. Not asked (and `false`) when
    /// `already_enabled`: the answer would change nothing, and asking would
    /// make a device that is offline at launch unable to connect.
    pub server_has_data: bool,
}

/// How a first sign-in treats the rows already on this device.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FirstRunChoice {
    /// Nothing to decide: sync is already on, or there is nothing local.
    Connect,
    /// Upload every local row, merging it into the account.
    UploadLocal,
    /// Delete every local row first, then take the account's copy.
    DiscardLocal,
}

/// Why sign-out, reset or rebuild did not happen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DisableError {
    /// This many changes are still waiting to upload. Retry with `force`
    /// to keep them in the rejection list instead.
    Pending(i64),
    Failed(String),
}

impl std::fmt::Display for DisableError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            // The frontend matches on this prefix.
            Self::Pending(n) => write!(f, "PENDING:{n}"),
            Self::Failed(m) => f.write_str(m),
        }
    }
}

impl From<String> for DisableError {
    fn from(message: String) -> Self {
        Self::Failed(message)
    }
}

/// Where the status goes. A trait so tests collect events without Tauri.
pub trait SyncEvents: Send + Sync {
    fn status(&self, view: &SyncStatusView);
    fn applied(&self);
    /// The PowerSync service has another address than the SDK was connected
    /// with (`connector.rs`): the app calls [`SyncController::reconnect`].
    /// Called from inside the SDK, so it must not wait for the reconnect.
    fn service_moved(&self);
}

/// Flags that must survive a relaunch, kept outside the database (the app
/// keeps them in `settings.json`, see `StoreSyncMarkers` in `lib.rs`). A
/// trait so tests use a fake.
pub trait SyncMarkers: Send + Sync {
    /// A rebuild dropped the rows but could not clear PowerSync's state:
    /// connecting would never download them again. Only a resync clears it.
    fn needs_resync(&self) -> bool;
    fn set_needs_resync(&self, needed: bool);
    /// The protocol version the sync API most recently refused (`426`), so a
    /// relaunch does not reconnect and fail again. `None` when nothing is
    /// paused.
    fn paused_for(&self) -> Option<u32>;
    fn set_paused_for(&self, protocol: Option<u32>);
    /// The subject of the account that turned sync on here: written by
    /// every enable, cleared by sign-out. The triggers and the queue belong
    /// to that account; a launch signed in as anybody else must not connect
    /// them (`resume`).
    fn enabled_for(&self) -> Option<String>;
    fn set_enabled_for(&self, subject: Option<&str>);
    /// The PowerSync service address the API at `api_url` named last, so a
    /// launch connects to it without asking the API first — a launch without
    /// a network included. `None` for any other API.
    fn service_endpoint(&self, api_url: &str) -> Option<String>;
    fn set_service_endpoint(&self, api_url: &str, endpoint: &str);
}

/// The app's events, emitted to every window.
pub struct TauriSyncEvents(pub tauri::AppHandle);

impl SyncEvents for TauriSyncEvents {
    fn status(&self, view: &SyncStatusView) {
        use tauri::Emitter as _;
        if let Err(e) = self.0.emit(STATUS_EVENT, view) {
            log::warn!("sync: could not emit the status: {e}");
        }
    }

    fn applied(&self) {
        use tauri::Emitter as _;
        if let Err(e) = self.0.emit(APPLIED_EVENT, ()) {
            log::warn!("sync: could not emit sync-applied: {e}");
        }
    }

    fn service_moved(&self) {
        let app = self.0.clone();
        tauri::async_runtime::spawn(async move {
            use tauri::Manager as _;
            let sync = app.state::<SyncController>();
            let db = app.state::<AppDb>();
            if let Err(e) = sync.reconnect(&db).await {
                log::error!("sync: could not connect to the service's new address: {e}");
            }
        });
    }
}

// ---- the controller ----

/// Tauri-managed state. Every transition takes `inner`'s lock, so two of
/// them never interleave.
pub struct SyncController {
    inner: tokio::sync::Mutex<State>,
    shared: Arc<Shared>,
    markers: Arc<dyn SyncMarkers>,
    device_id: String,
    http: reqwest::Client,
}

#[derive(Default)]
struct State {
    connected: bool,
    api: Option<Arc<Api>>,
    watcher: Option<JoinHandle<()>>,
    /// Whose sign-in sync was turned on or resumed with. The API client
    /// asks the token source for whoever is signed in *now*, so a running
    /// sync must not outlive a switch to another account (`prepare`).
    subject: Option<String>,
}

/// What the watcher task and the connector's pause callback share with the
/// controller. Never behind `inner`'s lock: the pause callback runs inside
/// the SDK's upload actor, which `disable` may be waiting on.
struct Shared {
    events: Arc<dyn SyncEvents>,
    markers: Arc<dyn SyncMarkers>,
    paused: AtomicBool,
    /// Ended by every halt and pause, first thing (`connector.rs`).
    turns: Arc<Turns>,
    /// Wakes the watcher so it sees `paused` and ends.
    wake: Notify,
    latest: Mutex<SyncStatusView>,
    /// The stream as the watcher last saw it; `None` once it ends.
    details: Mutex<Option<StreamDetails>>,
    /// Each credentials fetch's service address (`connector.rs`).
    credentials: Arc<CredentialsLog>,
    /// The API address and the service address it named last: the markers'
    /// copy, kept here too so a settings file that cannot be written does
    /// not make every start connect to a stale address.
    endpoint: Mutex<Option<(String, String)>>,
}

impl Shared {
    /// Emits `view` unless it is what was emitted last.
    fn publish(&self, view: SyncStatusView) {
        let mut latest = self.latest.lock().unwrap();
        if *latest == view {
            return;
        }
        *latest = view.clone();
        drop(latest);
        self.events.status(&view);
    }

    /// The service address to connect to for the API at `api_url`: the one
    /// it named last, or `None` before it has named one.
    fn endpoint_for(&self, api_url: &str) -> Option<String> {
        if let Some((api, endpoint)) = &*self.endpoint.lock().unwrap() {
            if api == api_url {
                return Some(endpoint.clone());
            }
        }
        self.markers.service_endpoint(api_url)
    }

    /// A token named `endpoint`, not the address the SDK was connected
    /// with: remember it, and have the app connect again.
    fn moved(&self, api_url: &str, endpoint: String) {
        log::info!("sync: the service has a new address, connecting to {endpoint}");
        self.markers.set_service_endpoint(api_url, &endpoint);
        *self.endpoint.lock().unwrap() = Some((api_url.to_string(), endpoint));
        self.events.service_moved();
    }

    /// The API refused this build's protocol (`426`): remember it, persist
    /// it, and stop — from outside the upload actor that is calling this,
    /// which the disconnect waits for. The watcher ends too, so no clone of
    /// the database outlives the connection (`AppDb::close` waits for every
    /// clone to go).
    fn pause(&self, protocol: u32, db: PowerSyncDatabase) {
        // Paused first: a `start` racing this either sees it and does not
        // connect, or took its turn before it and that turn ends right below.
        self.paused.store(true, Ordering::SeqCst);
        self.turns.end();
        self.markers.set_paused_for(Some(protocol));
        self.wake.notify_one();
        tokio::spawn(async move { db.disconnect().await });
    }
}

impl SyncController {
    /// `markers.set_paused_for` is called with [`PROTOCOL`] when the API
    /// refuses it, so it survives a relaunch; the app reads it back
    /// (`markers.paused_for`) and passes it to [`Self::resume`] at launch.
    pub fn new(
        device_id: impl Into<String>,
        events: Arc<dyn SyncEvents>,
        markers: Arc<dyn SyncMarkers>,
    ) -> Self {
        Self {
            inner: tokio::sync::Mutex::new(State::default()),
            shared: Arc::new(Shared {
                events,
                markers: markers.clone(),
                paused: AtomicBool::new(false),
                turns: Arc::default(),
                wake: Notify::new(),
                latest: Mutex::new(SyncStatusView::off()),
                details: Mutex::new(None),
                credentials: Arc::default(),
                endpoint: Mutex::new(None),
            }),
            markers,
            device_id: device_id.into(),
            http: super::http::client(),
        }
    }

    /// The status last emitted, for a window that mounts after the event.
    pub fn latest_status(&self) -> SyncStatusView {
        self.shared.latest.lock().unwrap().clone()
    }

    /// Whether `App.vue`'s launch-time `ensureDefault` gate must still wait:
    /// sync is meant to be on for this device but has not yet caught up with
    /// the account. A pure DB read — see [`has_completed_a_sync`]'s doc for
    /// why that matters — so, unlike [`Self::latest_status`], it cannot race
    /// the controller's own spawned `resume()` at launch: a signed-in device
    /// asking this the instant the frontend mounts gets the right answer
    /// even before `resume()` has run at all.
    ///
    /// True when triggers are installed (sync is meant to be on) and either
    /// the needs-resync marker is set (a rebuild left this device believing
    /// it is synced when it is not — see [`Self::rebuild`]), or this device
    /// has never applied a full checkpoint (`!has_completed_a_sync`).
    pub fn first_sync_pending(&self, c: &Connection) -> Result<bool, String> {
        if !triggers::installed(c)? {
            return Ok(false);
        }
        if self.markers.needs_resync() {
            return Ok(true);
        }
        Ok(!has_completed_a_sync(c)?)
    }

    /// Everything the sync details' expert mode shows (`sync_diagnostics`).
    /// Never waits for a transition: while one holds the controller, it says
    /// so instead of whether sync is connected.
    pub fn diagnostics(
        &self,
        c: &Connection,
        log_dir: Option<String>,
    ) -> Result<SyncDiagnostics, String> {
        let (transition, connected, subject, api_url) = match self.inner.try_lock() {
            Ok(state) => (
                false,
                Some(state.connected),
                state.subject.clone(),
                state.api.as_ref().map(|api| api.base().to_string()),
            ),
            Err(_) => (true, None, None, None),
        };
        let stream = if connected == Some(false) {
            None
        } else {
            self.shared.details.lock().unwrap().clone()
        };
        Ok(SyncDiagnostics {
            platform: "desktop",
            transition,
            connected,
            subject,
            paused: self.shared.paused.load(Ordering::SeqCst),
            paused_for_protocol: self.markers.paused_for(),
            protocol: PROTOCOL,
            needs_resync: self.markers.needs_resync(),
            enabled_for: self.markers.enabled_for(),
            device_id: self.device_id.clone(),
            api_url,
            credentials: self.shared.credentials.last(),
            first_sync_pending: self.first_sync_pending(c)?,
            stream,
            queue: diagnostics::queue_details(c)?,
            log_dir,
        })
    }

    /// Clears the persisted protocol pause, and lets this process reconnect
    /// on its own. Nothing calls this automatically: it is for a "the sync
    /// server was updated, try again" affordance, and for tests
    /// (`sync_clear_pause`).
    pub fn clear_pause(&self) {
        self.shared.paused.store(false, Ordering::SeqCst);
        self.markers.set_paused_for(None);
    }

    /// `GET /sync/history` for one row (`sync_history`). A plain read
    /// through this session's own API client; it does not touch the
    /// connector the controller may already be running.
    pub async fn history(
        &self,
        tokens: Arc<dyn AccessTokenSource>,
        session: &Session,
        table: &str,
        row_id: &str,
    ) -> Result<Vec<ChangeRecord>, String> {
        let api = self.api(tokens, session)?;
        api.history(table, row_id).await.map_err(|e| e.to_string())
    }

    /// `DELETE /sync/data` (`sync_delete_account_data`): deletes all of the
    /// account's data on the server, from every device. A plain request, like
    /// [`Self::history`]; the frontend then rebuilds this device's copy.
    pub async fn delete_account_data(
        &self,
        tokens: Arc<dyn AccessTokenSource>,
        session: &Session,
    ) -> Result<u64, String> {
        let api = self.api(tokens, session)?;
        api.delete_all_data().await.map_err(|e| e.to_string())
    }

    /// `DELETE /account` (`sync_delete_account`): deletes the whole account
    /// on the server, sign-in included. A plain request, like
    /// [`Self::history`]; the frontend then signs out and clears this device.
    pub async fn delete_account(
        &self,
        tokens: Arc<dyn AccessTokenSource>,
        session: &Session,
    ) -> Result<u64, String> {
        let api = self.api(tokens, session)?;
        api.delete_account().await.map_err(|e| e.to_string())
    }

    /// The data server's MCP address (`sync_mcp_resource`), or `None` when
    /// the server runs without MCP. A plain read, like [`Self::history`].
    pub async fn mcp_resource(
        &self,
        tokens: Arc<dyn AccessTokenSource>,
        session: &Session,
    ) -> Result<Option<String>, String> {
        let api = self.api(tokens, session)?;
        api.mcp_resource().await.map_err(|e| e.to_string())
    }

    /// One request to `/integrations/*` (`sync_integrations`), as
    /// [`Api::integrations`] takes it. A plain request, like
    /// [`Self::history`]; needs a sign-in, not sync.
    pub async fn integrations(
        &self,
        tokens: Arc<dyn AccessTokenSource>,
        session: &Session,
        method: &str,
        path: &str,
        body: Option<String>,
    ) -> Result<String, ApiError> {
        let api = self
            .api(tokens, session)
            .map_err(|err| ApiError::Refused(400, err))?;
        api.integrations(method, path, body).await
    }

    /// What a first sign-in needs to know. Asks the API only when sync is
    /// not already on.
    ///
    /// Sync still running for another account — its session was refused in
    /// the background, and somebody else has just signed in — is stopped
    /// first: its API client would otherwise go on uploading that account's
    /// queue with the new account's token.
    pub async fn prepare(
        &self,
        db: &AppDb,
        tokens: Arc<dyn AccessTokenSource>,
        session: &Session,
    ) -> Result<Prepared, String> {
        let api = self.api(tokens, session)?;
        {
            let mut state = self.inner.lock().await;
            if state
                .subject
                .as_ref()
                .is_some_and(|s| *s != session.subject)
            {
                self.halt(&mut state, db).await?;
                let owner = state.subject.take().unwrap_or_default();
                state.api = None;
                // Not "off": the triggers and queue are still that account's,
                // and the user is about to be asked what becomes of them.
                self.publish_switched(db, &owner).await;
            }
        }
        let (already_enabled, local_rows) = db
            .read(|c| Ok((triggers::installed(c)?, backfill::local_row_count(c)?)))
            .await?;
        let switched_from = self.switched_from(already_enabled, session);
        if already_enabled {
            return Ok(Prepared {
                already_enabled,
                local_rows,
                server_has_data: false,
                switched_from,
            });
        }
        let status = api.status().await.map_err(|e| e.to_string())?;
        Ok(Prepared {
            already_enabled,
            local_rows,
            server_has_data: status.has_data,
            switched_from,
        })
    }

    /// Turns sync on after a first sign-in, treating the local rows as
    /// `choice` says, and connects.
    ///
    /// - `Connect` only when sync is already on or there is nothing local
    ///   to decide about; installs the triggers without a back-fill.
    /// - `UploadLocal` installs the triggers and queues every local row, in
    ///   one savepoint. Refused once sync is on: a second back-fill would
    ///   queue everything again. Changes a sign-out kept in the not-saved
    ///   list (code `0`) whose rows it queues are dismissed there: they are
    ///   uploaded after all.
    /// - `DiscardLocal` wipes the synced tables — with no triggers, so the
    ///   wipe uploads nothing — then installs them. The not-saved list stays.
    ///   When triggers are still there (another account's sync, whose
    ///   session was refused in the background and never signed out), that
    ///   sign-out happens first: its waiting changes are kept in the
    ///   not-saved list, its triggers removed and PowerSync's state cleared.
    pub async fn enable(
        &self,
        db: &AppDb,
        tokens: Arc<dyn AccessTokenSource>,
        session: &Session,
        choice: FirstRunChoice,
    ) -> Result<(), String> {
        let api = self.api(tokens, session)?;
        let mut state = self.inner.lock().await;
        if choice != FirstRunChoice::DiscardLocal {
            let enabled = db.read(triggers::installed).await?;
            if let Some(owner) = self.switched_from(enabled, session) {
                return Err(format!(
                    "{SWITCHED}: sync on this device belongs to {owner}; keep the server's copy or cancel"
                ));
            }
        }
        match choice {
            FirstRunChoice::Connect => db.write(connect_only).await?,
            FirstRunChoice::UploadLocal => {
                db.write(|c| {
                    refuse_if_enabled(c)?;
                    with_savepoint(c, SAVEPOINT, || {
                        // The account numbers the uploaded tasks itself.
                        task_numbers::forget(c)?;
                        triggers::install(c)?;
                        backfill::queue_backfill(c)?;
                        rejections::dismiss_backfilled(c, SIGNED_OUT_REASON).map(|_| ())
                    })
                })
                .await?
            }
            FirstRunChoice::DiscardLocal => {
                // Whatever still runs belongs to the rows about to go.
                self.halt(&mut state, db).await?;
                if db.write(discard_local).await? {
                    self.markers.set_needs_resync(false);
                }
            }
        }
        self.markers.set_enabled_for(Some(&session.subject));
        state.subject = Some(session.subject.clone());
        self.start(&mut state, db, api).await
    }

    /// At launch: when signed in, sync was on, and the API takes this
    /// build's protocol, reinstall the triggers and connect. Returns whether
    /// it connected. A device paused for this build's protocol asks the
    /// server first (`GET /sync/status`), and the pause ends once the server
    /// takes it again: nobody has to update the app for a server that has
    /// learnt to take it.
    ///
    /// Reinstalling is not redundant: the core bakes a table's column list
    /// into its triggers when they are created, so after an update that
    /// syncs a new column the old triggers would neither upload nor diff it.
    pub async fn resume(
        &self,
        db: &AppDb,
        tokens: Arc<dyn AccessTokenSource>,
        session: Option<&Session>,
        paused_for: Option<u32>,
    ) -> Result<bool, String> {
        let Some(session) = session else {
            return Ok(false);
        };
        // Taken before looking at the triggers: a sign-out running meanwhile
        // removes them, and must not be undone by a check made before it.
        let mut state = self.inner.lock().await;
        if !db.read(triggers::installed).await? {
            return Ok(false);
        }
        match self.markers.enabled_for() {
            // A device from before the marker: no switch was ever recorded
            // on it, so sync is the signed-in account's.
            None => self.markers.set_enabled_for(Some(&session.subject)),
            Some(owner) if owner != session.subject => {
                // Another account's triggers and queue: connecting would
                // upload them with this account's token. The user decides.
                self.publish_switched(db, &owner).await;
                return Ok(false);
            }
            Some(_) => {}
        }
        if self.markers.needs_resync() {
            // A rebuild before the last exit could not clear PowerSync's
            // state. Keep the API so the resync can connect, but do not.
            state.api = Some(self.api(tokens, session)?);
            let message = format!("{NEEDS_RESYNC}: {REBUILT_BUT_SYNCED}");
            self.publish_stuck(db, &message).await;
            return Ok(false);
        }
        let api = self.api(tokens, session)?;
        if paused_for == Some(PROTOCOL) {
            if !server_takes_this_build(&api).await {
                self.shared.paused.store(true, Ordering::SeqCst);
                self.publish_idle(db).await;
                return Ok(false);
            }
            log::info!("sync: the server takes protocol {PROTOCOL} again; the pause ends");
            self.clear_pause();
        }
        state.subject = Some(session.subject.clone());
        let started = match db.write(triggers::install).await {
            Ok(()) => self.start(&mut state, db, api).await,
            Err(e) => Err(e),
        };
        if let Err(e) = started {
            // Sync is meant to be on: saying "off" would hide that it is not.
            log::error!("sync: could not resume at launch: {e}");
            self.publish_stuck(db, &format!("sync could not start: {e}"))
                .await;
            return Err(e);
        }
        Ok(true)
    }

    /// Connects again, to the service address a token named last
    /// ([`SyncEvents::service_moved`]). Nothing when sync is not connected:
    /// a halt or a pause since then has the last word.
    pub async fn reconnect(&self, db: &AppDb) -> Result<(), String> {
        let mut state = self.inner.lock().await;
        if !state.connected {
            return Ok(());
        }
        self.halt(&mut state, db).await?;
        self.restart(&mut state, db, true).await
    }

    /// Sign-out: disconnect, remove the triggers and forget the server's
    /// state. Local rows stay, without their task numbers: those are the
    /// account's.
    pub async fn disable(&self, db: &AppDb, force: bool) -> Result<(), DisableError> {
        let mut state = self.inner.lock().await;
        refuse_pending(db, force).await?;
        let was_connected = state.connected;
        self.halt(&mut state, db).await?;
        let outcome = self
            .after_halt(&mut state, db, was_connected, |c| {
                with_savepoint(c, SAVEPOINT, || {
                    if let Err(n) = keep_pending(c, force, SIGNED_OUT_REASON)? {
                        return Ok(Err(n));
                    }
                    triggers::remove(c)?;
                    clear_server_state(c)?;
                    task_numbers::forget(c)?;
                    Ok(Ok(()))
                })
            })
            .await?;
        if let Err(n) = outcome {
            // A change arrived between the check and the disconnect.
            self.restart(&mut state, db, was_connected).await?;
            return Err(DisableError::Pending(n));
        }
        state.api = None;
        state.subject = None;
        self.markers.set_enabled_for(None);
        // `clear_server_state` (`powersync_clear`) just ran, so whatever a
        // previous rebuild left unresolved is resolved now too — otherwise
        // signing back in on this device would ask for a pointless resync
        // for a condition sign-out already cleared.
        self.markers.set_needs_resync(false);
        self.publish_idle(db).await;
        Ok(())
    }

    /// Resync from the server: forget the server's state, keep the triggers
    /// and the rows, connect again.
    ///
    /// Forced, what the queue held is not simply dropped: an insert whose row
    /// is still here has never reached the server, so it is queued again as
    /// a back-fill `PUT` of the row as it is now (which carries its later
    /// edits too). Edits and deletes of rows the server has are kept in the
    /// not-saved list (code `0`) — the server's copy replaces them.
    pub async fn reset(&self, db: &AppDb, force: bool) -> Result<(), DisableError> {
        let mut state = self.inner.lock().await;
        let Some(api) = state.api.clone() else {
            return Err(DisableError::Failed("sync is not on".into()));
        };
        refuse_pending(db, force).await?;
        let was_connected = state.connected;
        self.halt(&mut state, db).await?;
        let outcome = self
            .after_halt(&mut state, db, was_connected, |c| {
                with_savepoint(c, SAVEPOINT, || {
                    let entries = pending_entries(c)?;
                    if !entries.is_empty() && !force {
                        return Ok(Err(entries.len() as i64));
                    }
                    let (inserts, edits) = split_for_resync(&entries);
                    let mut kept: Vec<_> = edits
                        .into_iter()
                        .map(|e| (e, NOT_SENT, RESYNC_REASON.to_string()))
                        .collect();
                    for entry in inserts_whose_row_is_gone(c, &entries, &inserts)? {
                        kept.push((entry, NOT_SENT, LOST_INSERT_REASON.to_string()));
                    }
                    rejections::record(c, &kept)?;
                    clear_server_state(c)?;
                    backfill::queue_backfill_rows(c, &inserts)?;
                    Ok(Ok(()))
                })
            })
            .await?;
        if let Err(n) = outcome {
            self.restart(&mut state, db, was_connected).await?;
            return Err(DisableError::Pending(n));
        }
        self.start(&mut state, db, api).await?;
        // PowerSync's state is clear now: a failed rebuild is recovered.
        self.markers.set_needs_resync(false);
        Ok(())
    }

    /// `db::rebuild_database`, and — when sync is on — forgetting the
    /// server's state too, or the empty database would believe it is fully
    /// synced and never download again. Waiting changes follow the sign-out
    /// rule; forced, they are kept as rejections, with the rows as they were
    /// before the drop.
    pub async fn rebuild(&self, db: &AppDb, force: bool) -> Result<(), DisableError> {
        let mut state = self.inner.lock().await;
        let was_connected = state.connected;
        // Before anything is halted or snapshotted: refused later, inside the
        // drop below, it would read as a rebuild that needs a resync.
        db.read(crate::db::refuse_if_schema_ahead).await?;
        let syncing = db.read(triggers::installed).await?;
        if syncing {
            refuse_pending(db, force).await?;
        }
        // Disconnected first so a checkpoint or upload already in flight
        // cannot land in the middle of the drop.
        self.halt(&mut state, db).await?;
        if !syncing {
            db.write(crate::db::rebuild_database).await?;
            return Ok(());
        }
        // Until the drop, a failure changes nothing and `after_halt`
        // reconnects. From the drop on, the rows are gone: a failure there is
        // reported as `NeedsResync`, never reconnected (see below).
        let outcome = self
            .after_halt(&mut state, db, was_connected, |c| {
                let entries = pending_entries(c)?;
                if !entries.is_empty() && !force {
                    return Ok(Rebuilt::Pending(entries.len() as i64));
                }
                // Taken now: the rows and `sync_rejections` are about to go.
                let mut kept = Vec::with_capacity(entries.len());
                for entry in &entries {
                    let local_row = rejections::snapshot_row(c, &entry.table, &entry.id)?;
                    kept.push((entry, NOT_SENT, REBUILD_REASON.to_string(), local_row));
                }
                if let Err(e) = crate::db::rebuild_database(c) {
                    return Ok(Rebuilt::NeedsResync(e));
                }
                // Each step once more before giving up: a busy file is the
                // likely cause. The copies first, and on their own: a clear
                // that fails must not take them with it. If they cannot be
                // written, the queue is not cleared either and still holds
                // the changes; the resync this leads to records them from
                // there — without the rows, which are gone: a waiting insert
                // with the data it was queued with (`LOST_INSERT_REASON`), an
                // edit or delete as the op it was.
                let record =
                    || with_savepoint(c, SAVEPOINT, || rejections::record_with_snapshots(c, &kept));
                if let Err(e) = record().or_else(|_| record()) {
                    return Ok(Rebuilt::NeedsResync(e));
                }
                let forget = || with_savepoint(c, SAVEPOINT, || clear_server_state(c));
                match forget().or_else(|_| forget()) {
                    Ok(()) => Ok(Rebuilt::Done),
                    Err(e) => Ok(Rebuilt::NeedsResync(e)),
                }
            })
            .await?;
        match outcome {
            Rebuilt::Done => {
                // PowerSync's state is clear now, as after a resync: a
                // resync an earlier rebuild left needed is not needed any
                // more, and sync, held off for it, may connect again.
                let needed_resync = self.markers.needs_resync();
                self.markers.set_needs_resync(false);
                self.restart(&mut state, db, was_connected || needed_resync)
                    .await?;
                Ok(())
            }
            Rebuilt::Pending(n) => {
                self.restart(&mut state, db, was_connected).await?;
                Err(DisableError::Pending(n))
            }
            Rebuilt::NeedsResync(e) => {
                // The tables are empty but PowerSync still believes it holds
                // the server's data: connected now, it would never download
                // it again. Stay off until a resync (`reset`) clears that.
                log::error!("sync: the rebuild could not forget the server's state: {e}");
                let message = format!("{NEEDS_RESYNC}: {REBUILT_BUT_SYNCED} ({e})");
                // Persisted, so a relaunch does not reconnect either.
                self.markers.set_needs_resync(true);
                self.publish_stuck(db, &message).await;
                Err(DisableError::Failed(message))
            }
        }
    }
}

/// The priority `powersync_core`'s `mark_completed` (`sync/sync_local.rs`)
/// writes to `ps_sync_state` for a *full*, non-partial checkpoint. Mirrors
/// `powersync_core::sync::bucket_priority::BucketPriority::SENTINEL`
/// (`i32::MAX`) — that crate does not re-export it, so it is pinned here as a
/// plain constant instead.
const FULL_SYNC_PRIORITY: i64 = i32::MAX as i64;

/// True once this device has applied at least one full checkpoint from the
/// server — a pure SQL read of `ps_sync_state`, `powersync_core`'s own
/// persisted sync-completion table (created in that crate's schema migration
/// 7, `migrations.rs`; migration 13 only changes its timestamp column's
/// units, microseconds instead of a formatted string).
///
/// This is deliberately not the SDK's in-memory `SyncStatusData`/
/// `StatusSnapshot` that [`status_view`] reads (via `stream.subscription.
/// last_synced_at()`, `ps_stream_subscriptions`): that stream only reflects
/// reality once a connection has actually been made and the SDK has had a
/// chance to publish a status update, which is exactly what races the
/// controller's spawned `resume()` at launch. `ps_sync_state`, in contrast,
/// is written directly by `mark_completed` the instant a checkpoint finishes
/// applying — with priority `BucketPriority::SENTINEL` for a full sync, after
/// deleting any row for a higher (numerically lower) priority — so reading it
/// needs no running connection at all and cannot be "not yet published".
///
/// `powersync_clear` (`SELECT powersync_clear(0)`, `queue::clear_server_state`
/// — called by [`SyncController::disable`], [`SyncController::reset`] and
/// [`SyncController::rebuild`]) deletes the whole table via its own
/// `clear_has_synced`, so this correctly goes back to `false` after any of
/// them, exactly like the SDK's own status would.
fn has_completed_a_sync(c: &Connection) -> Result<bool, String> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM ps_sync_state WHERE priority = ?1)",
        [FULL_SYNC_PRIORITY],
        |r| r.get::<_, bool>(0),
    )
    .map_err(|e| e.to_string())
}

impl SyncController {
    /// The account sync belongs to here, if it is on (`enabled`) and that is
    /// not `session`'s. A missing marker is nobody else's.
    fn switched_from(&self, enabled: bool, session: &Session) -> Option<String> {
        self.markers
            .enabled_for()
            .filter(|owner| enabled && *owner != session.subject)
    }
}

/// `FirstRunChoice::Connect`'s part of the database work.
fn connect_only(c: &Connection) -> Result<(), String> {
    if triggers::installed(c)? {
        // Installed again, not kept: they may be an older build's, made
        // before this one synced a new column or table, and a launch
        // without a stored session never refreshed them (`resume`).
        return triggers::install(c);
    }
    let local = backfill::local_row_count(c)?;
    if local > 0 {
        return Err(format!(
            "this device holds {local} rows the account does not have yet; \
             choose whether to upload or discard them first"
        ));
    }
    triggers::install(c)
}

fn refuse_if_enabled(c: &Connection) -> Result<(), String> {
    if triggers::installed(c)? {
        return Err("sync is already on for this device".into());
    }
    Ok(())
}

/// `FirstRunChoice::DiscardLocal`'s part of the database work. Returns
/// whether it had to sign the previous sync out first — then PowerSync's
/// state has been cleared as well.
fn discard_local(c: &Connection) -> Result<bool, String> {
    let still_on = triggers::installed(c)?;
    if still_on {
        with_savepoint(c, SAVEPOINT, || {
            keep_pending(c, true, SIGNED_OUT_REASON)?
                .map_err(|n| format!("{n} changes could not be kept"))?;
            triggers::remove(c)?;
            clear_server_state(c)
        })?;
    }
    // Not inside the savepoint: the wipe is a transaction of its own.
    crate::db::wipe_synced_data(c)?;
    triggers::install(c)?;
    Ok(still_on)
}

/// The last waiting insert of each row in `inserts` that is no longer on
/// this device — so the back-fill cannot send it — unless a delete of the
/// row is queued after it: inserted and deleted here, it never mattered to
/// the server. Such an insert is kept as not saved, with the data it was
/// queued with.
fn inserts_whose_row_is_gone<'a>(
    c: &Connection,
    entries: &'a [CrudEntry],
    inserts: &[(String, String)],
) -> Result<Vec<&'a CrudEntry>, String> {
    let mut lost = Vec::new();
    for (table, id) in inserts {
        if rejections::snapshot_row(c, table, id)?.is_some() {
            continue;
        }
        let of_row: Vec<&CrudEntry> = entries
            .iter()
            .filter(|e| e.table == *table && e.id == *id)
            .collect();
        let Some(last_put) = of_row
            .iter()
            .rposition(|e| matches!(e.update_type, UpdateType::Put))
        else {
            continue;
        };
        let deleted_after = of_row[last_put..]
            .iter()
            .any(|e| matches!(e.update_type, UpdateType::Delete));
        if !deleted_after {
            lost.push(of_row[last_put]);
        }
    }
    Ok(lost)
}

/// What a forced resync does with the upload queue: the rows with a waiting
/// insert, to queue again as a back-fill (each once, in queue order), and
/// the edits and deletes of every other row, to keep in the not-saved list.
/// An edit or delete of a row inserted here is neither: the row's state now
/// is what the back-fill sends, and a row inserted and deleted here never
/// reached the server at all.
fn split_for_resync(entries: &[CrudEntry]) -> (Vec<(String, String)>, Vec<&CrudEntry>) {
    let mut inserts: Vec<(String, String)> = Vec::new();
    for entry in entries {
        let row = (entry.table.clone(), entry.id.clone());
        if matches!(entry.update_type, UpdateType::Put) && !inserts.contains(&row) {
            inserts.push(row);
        }
    }
    let edits = entries
        .iter()
        .filter(|e| {
            !inserts
                .iter()
                .any(|(table, id)| *table == e.table && *id == e.id)
        })
        .collect();
    (inserts, edits)
}

/// The quick check before disconnecting, so the common refusal does not
/// interrupt a running sync. Checked again inside the write that clears.
async fn refuse_pending(db: &AppDb, force: bool) -> Result<(), DisableError> {
    if force {
        return Ok(());
    }
    let (pending, _) = db.read(counts).await?;
    if pending > 0 {
        return Err(DisableError::Pending(pending));
    }
    Ok(())
}

/// Whether the server says it takes [`PROTOCOL`] again. Unreachable, or too
/// old to say: no, and the pause stays until the next look.
async fn server_takes_this_build(api: &Api) -> bool {
    match api.status().await {
        Ok(status) => status.takes(PROTOCOL),
        Err(e) => {
            log::info!("sync: paused; could not ask the server about the protocol: {e}");
            false
        }
    }
}

#[path = "controller_lifecycle.rs"]
mod lifecycle;

#[cfg(test)]
#[path = "controller_tests/mod.rs"]
mod tests;
