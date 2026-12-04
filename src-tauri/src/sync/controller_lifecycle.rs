//! The controller's internals: starting and halting the connection, the
//! status watcher, and the idle and needs-resync views. Split from
//! `controller.rs`, whose transitions (`enable`, `resume`, `disable`,
//! `reset`, `rebuild`) are built from these.

use std::pin::pin;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Instant;

use futures_lite::StreamExt as _;
use powersync::{PowerSyncDatabase, SyncOptions};

use super::{
    counts, status_view, sync_target, AccessTokenSource, Api, AppDb, Session, Shared, State,
    StatusSnapshot, StatusTracker, SyncController, SyncState, SyncStatusView, TICK,
};
use crate::sync::connector::{Moved, Paused, SyncAuthenticator, SyncConnector, Turn};
use crate::sync::diagnostics::{now, ErrorSince};
use rusqlite::Connection;

impl SyncController {
    pub(super) fn api(
        &self,
        tokens: Arc<dyn AccessTokenSource>,
        session: &Session,
    ) -> Result<Arc<Api>, String> {
        let (api_url, _resource) = sync_target(session).map_err(|e| e.to_string())?;
        Api::new(api_url, self.http.clone(), tokens, self.device_id.as_str()).map(Arc::new)
    }

    /// Connects through `api` and starts the status watcher — unless the API
    /// has refused this build's protocol, in which case it only says so.
    pub(super) async fn start(
        &self,
        state: &mut State,
        db: &AppDb,
        api: Arc<Api>,
    ) -> Result<(), String> {
        stop_watcher(state).await;
        state.api = Some(api.clone());
        let turn = Turn::begin(&self.shared.turns);
        if self.shared.paused.load(Ordering::SeqCst) {
            state.connected = false;
            self.publish_idle(db).await;
            return Ok(());
        }
        let database = db.database().await?;
        // Weak: the connector lives in the SDK's sync tasks, which must not
        // keep the controller alive.
        let shared = Arc::downgrade(&self.shared);
        let for_pause = database.clone();
        let paused: Paused = Arc::new(move |protocol| {
            if let Some(shared) = shared.upgrade() {
                shared.pause(protocol, for_pause.clone());
            }
        });
        // Before the API has named the service's address, its own address
        // stands in: the first token names the real one, and nothing reaches
        // the stand-in (`connector.rs`).
        let api_url = api.base().to_string();
        let endpoint = self
            .shared
            .endpoint_for(&api_url)
            .unwrap_or_else(|| api_url.clone());
        let shared = Arc::downgrade(&self.shared);
        let moved: Moved = Arc::new(move |endpoint| {
            if let Some(shared) = shared.upgrade() {
                shared.moved(&api_url, endpoint);
            }
        });
        let authenticator = SyncAuthenticator::new(
            api.clone(),
            turn.clone(),
            endpoint.clone(),
            moved,
            self.shared.credentials.clone(),
        );
        let connector = SyncConnector {
            db: database.clone(),
            api,
            turn,
            paused,
        };
        db.connect(SyncOptions::new(&endpoint, authenticator, connector))
            .await?;
        state.connected = true;
        state.watcher = Some(tokio::spawn(watch(database, self.shared.clone())));
        Ok(())
    }

    /// Connects again with the API it last used, if it was connected.
    pub(super) async fn restart(
        &self,
        state: &mut State,
        db: &AppDb,
        was_connected: bool,
    ) -> Result<(), String> {
        match (was_connected, state.api.clone()) {
            (true, Some(api)) => self.start(state, db, api).await,
            _ => Ok(()),
        }
    }

    /// Runs `f` on the writer after [`Self::halt`]. If `f` fails, sync is
    /// connected again first, so a device whose triggers are still there does
    /// not silently stop syncing. Only for work that changes nothing when it
    /// fails — `disable` and `reset` run in a savepoint that rolls back;
    /// `rebuild` reports failures after its drop as a value instead, because
    /// those are not rolled back and must not reconnect.
    pub(super) async fn after_halt<T>(
        &self,
        state: &mut State,
        db: &AppDb,
        was_connected: bool,
        f: impl FnOnce(&Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        match db.write(f).await {
            Ok(value) => Ok(value),
            Err(e) => {
                if let Err(again) = self.restart(state, db, was_connected).await {
                    log::error!("sync: could not reconnect after a failed change ({e}): {again}");
                }
                Err(e)
            }
        }
    }

    /// Stops the watcher and disconnects.
    pub(super) async fn halt(&self, state: &mut State, db: &AppDb) -> Result<(), String> {
        // Before anything that waits: nothing new may go out from here on.
        self.shared.turns.end();
        stop_watcher(state).await;
        *self.shared.details.lock().unwrap() = None;
        db.disconnect().await?;
        state.connected = false;
        Ok(())
    }

    /// Stuck, with `message`: sync is meant to be on but is not — until a
    /// resync from the server, or a relaunch that starts it.
    pub(super) async fn publish_stuck(&self, db: &AppDb, message: &str) {
        let (pending, rejected) = db.read(counts).await.unwrap_or((0, 0));
        self.shared.publish(SyncStatusView {
            state: SyncState::Stuck,
            uploading: false,
            downloading: false,
            last_synced_at: None,
            pending,
            rejections: rejected,
            message: Some(message.to_string()),
        });
    }

    /// Sync here belongs to `owner`, not to the account signed in: not
    /// connected until the user keeps the server's copy (`DiscardLocal`) —
    /// the message names `owner` for the choice.
    pub(super) async fn publish_switched(&self, db: &AppDb, owner: &str) {
        let (pending, rejected) = db.read(counts).await.unwrap_or((0, 0));
        self.shared.publish(SyncStatusView {
            state: SyncState::Switched,
            uploading: false,
            downloading: false,
            last_synced_at: None,
            pending,
            rejections: rejected,
            message: Some(owner.to_string()),
        });
    }

    /// Publishes the not-connected view: off, or paused.
    pub(super) async fn publish_idle(&self, db: &AppDb) {
        let (pending, rejected) = db.read(counts).await.unwrap_or_else(|e| {
            log::warn!("sync: could not count the upload queue: {e}");
            (0, 0)
        });
        let paused = self.shared.paused.load(Ordering::SeqCst);
        self.shared.publish(status_view(
            &StatusSnapshot::default(),
            pending,
            rejected,
            paused,
            None,
        ));
    }
}

/// Aborts the watcher and waits for it to actually end, so the
/// `PowerSyncDatabase` clone it holds is gone by the time this returns — not
/// just scheduled to go. `abort()` alone only marks the task for
/// cancellation; the task, and whatever it owns, is not dropped until the
/// runtime next polls it. That gap does not matter to `start()` (its caller
/// re-clones the database for a new watcher regardless), but it does to
/// `AppDb::close`, which waits for every clone to go: a watcher still winding
/// down is exactly the clone that would make it time out.
pub(super) async fn stop_watcher(state: &mut State) {
    if let Some(watcher) = state.watcher.take() {
        watcher.abort();
        let _ = watcher.await;
    }
}

/// While connected: every SDK status change, every write to the queue or
/// the rejection log, and a periodic tick become a view; changed views and
/// newly applied downloads are emitted. Ends once sync is paused.
async fn watch(db: PowerSyncDatabase, shared: Arc<Shared>) {
    let mut current = db.status();
    let mut tracker = StatusTracker::new(StatusSnapshot::of(&current, true).last_synced_at);
    let mut since = ErrorSince::default();
    let mut statuses = pin!(db.watch_status());
    let mut tables = pin!(db.watch_tables(false, ["ps_crud", "sync_rejections"]));
    loop {
        let (pending, rejected) = match queue_counts(&db).await {
            Ok(n) => n,
            Err(e) => {
                log::warn!("sync: could not count the upload queue: {e}");
                (0, 0)
            }
        };
        let paused = shared.paused.load(Ordering::SeqCst);
        let snapshot = StatusSnapshot::of(&current, true);
        let (view, applied) = tracker.step(&snapshot, pending, rejected, paused, Instant::now());
        *shared.details.lock().unwrap() = Some(since.step(tracker.shown(), &now()));
        shared.publish(view);
        if applied {
            shared.events.applied();
        }
        if paused {
            *shared.details.lock().unwrap() = None;
            break;
        }
        tokio::select! {
            next = statuses.next() => match next {
                Some(status) => current = status,
                None => break,
            },
            next = tables.next() => if next.is_none() { break; },
            _ = tokio::time::sleep(TICK) => {}
            _ = shared.wake.notified() => {}
        }
    }
}

async fn queue_counts(db: &PowerSyncDatabase) -> Result<(i64, i64), String> {
    let reader = db.reader().await.map_err(|e| e.to_string())?;
    counts(&reader)
}
