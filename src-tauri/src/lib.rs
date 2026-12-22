// `pub` only for the two-device end-to-end test (`tests/sync_two_devices.rs`),
// which drives the real database, sync controller and connector from outside
// the crate, exactly as the Tauri commands do. Nothing else links this
// library.
pub mod auth;
mod commands;
pub mod db;
pub mod db_handle;
mod fonts;
pub mod identity;
mod idle;
mod migrations;
mod server_clock;
mod sql_bridge;
#[cfg(desktop)]
mod startup;
pub mod sync;
#[cfg(test)]
mod test_rows;
#[cfg(windows)]
mod thumbbar;
mod tray;
mod update;

use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{Emitter, Manager};

use db::DbPath;
use db_handle::AppDb;

/// Told to the webview when the window goes to the tray or is minimised, where
/// the page's own visibility may not change (`src/notes/useAutoLock.ts`).
const NOTE_WINDOW_HIDDEN: &str = "note-window-hidden";

/// Read the configured database path from the settings store, if any.
fn read_stored_db_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri_plugin_store::StoreExt;
    let store = app.store("settings.json").ok()?;
    let v = store.get(identity::setting_key!("dbPath"))?;
    Some(PathBuf::from(v.as_str()?))
}

/// Env var that points a *debug* build at a scratch database, so a second
/// instance (or a run that must not touch the real file) needs no setup.
const DB_PATH_OVERRIDE_ENV: &str = identity::DB_PATH_OVERRIDE_ENV;

/// Which database file to open: the debug-only override when there is one,
/// otherwise the stored path, otherwise the default in the app data dir. The
/// second value says the override won, so the caller neither persists the
/// path nor applies a pending move. Pure, so it is testable without an app;
/// `debug` is `cfg!(debug_assertions)` at the one call site, and a release
/// build never honours the variable.
fn choose_db_path(
    debug: bool,
    override_path: Option<String>,
    stored: Option<PathBuf>,
    default: PathBuf,
) -> (PathBuf, bool) {
    match override_path.filter(|p| debug && !p.trim().is_empty()) {
        Some(p) => (PathBuf::from(p), true),
        None => (stored.unwrap_or(default), false),
    }
}

#[cfg(test)]
mod choose_db_path_tests {
    use super::*;

    fn stored() -> Option<PathBuf> {
        Some(std::path::Path::new("/real").join(crate::identity::DB_FILE_NAME))
    }

    #[test]
    fn a_debug_build_uses_the_override() {
        let (path, overridden) = choose_db_path(
            true,
            Some("/tmp/scratch.db".into()),
            stored(),
            "/default.db".into(),
        );
        assert_eq!(path, PathBuf::from("/tmp/scratch.db"));
        assert!(overridden);
    }

    #[test]
    fn a_release_build_ignores_the_override() {
        let (path, overridden) = choose_db_path(
            false,
            Some("/tmp/scratch.db".into()),
            stored(),
            "/default.db".into(),
        );
        assert_eq!(
            path,
            std::path::Path::new("/real").join(crate::identity::DB_FILE_NAME)
        );
        assert!(!overridden);
    }

    #[test]
    fn a_blank_override_counts_as_unset() {
        let (path, overridden) =
            choose_db_path(true, Some("  ".into()), None, "/default.db".into());
        assert_eq!(path, PathBuf::from("/default.db"));
        assert!(!overridden);
    }

    #[test]
    fn without_an_override_the_stored_path_wins_over_the_default() {
        assert_eq!(
            choose_db_path(true, None, stored(), "/d.db".into()).0,
            std::path::Path::new("/real").join(crate::identity::DB_FILE_NAME)
        );
        assert_eq!(
            choose_db_path(true, None, None, "/d.db".into()).0,
            PathBuf::from("/d.db")
        );
    }
}

/// Read this machine's persisted id from the settings store, if any. Lives
/// beside `knorky.dbPath` in the same store, not in the database: it names the
/// machine, and the database is the thing that syncs between machines.
fn read_stored_device_id(app: &tauri::AppHandle) -> Option<String> {
    use tauri_plugin_store::StoreExt;
    let store = app.store("settings.json").ok()?;
    let v = store.get(identity::setting_key!("deviceId"))?;
    Some(v.as_str()?.to_string())
}

/// Persist this machine's id to the settings store, following the exact same
/// read/write-a-store-key convention as the rest of this file.
fn persist_device_id(app: &tauri::AppHandle, id: &str) {
    use tauri_plugin_store::StoreExt;
    if let Ok(store) = app.store("settings.json") {
        store.set(identity::setting_key!("deviceId"), id.to_string());
        let _ = store.save();
    }
}

/// `knorky.sync.needsResync`, `knorky.sync.pausedForProtocol`,
/// `knorky.sync.enabledFor` and `knorky.sync.serviceEndpoint` in
/// `settings.json`: what sync must remember across a relaunch. See
/// `SyncMarkers` for what each one means.
struct StoreSyncMarkers(tauri::AppHandle);

const NEEDS_RESYNC_KEY: &str = identity::setting_key!("sync.needsResync");
const PAUSED_FOR_KEY: &str = identity::setting_key!("sync.pausedForProtocol");
const ENABLED_FOR_KEY: &str = identity::setting_key!("sync.enabledFor");
const SERVICE_ENDPOINT_KEY: &str = identity::setting_key!("sync.serviceEndpoint");

impl sync::controller::SyncMarkers for StoreSyncMarkers {
    fn needs_resync(&self) -> bool {
        use tauri_plugin_store::StoreExt;
        self.0
            .store("settings.json")
            .ok()
            .and_then(|store| store.get(NEEDS_RESYNC_KEY))
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
    }

    fn set_needs_resync(&self, needed: bool) {
        use tauri_plugin_store::StoreExt;
        if let Ok(store) = self.0.store("settings.json") {
            if needed {
                store.set(NEEDS_RESYNC_KEY, true);
            } else {
                store.delete(NEEDS_RESYNC_KEY);
            }
            if let Err(e) = store.save() {
                log::error!("could not save {NEEDS_RESYNC_KEY}: {e}");
            }
        }
    }

    fn paused_for(&self) -> Option<u32> {
        use tauri_plugin_store::StoreExt;
        self.0
            .store("settings.json")
            .ok()
            .and_then(|store| store.get(PAUSED_FOR_KEY))
            .and_then(|v| paused_for_from_value(&v))
    }

    fn set_paused_for(&self, protocol: Option<u32>) {
        use tauri_plugin_store::StoreExt;
        if let Ok(store) = self.0.store("settings.json") {
            match protocol {
                Some(p) => store.set(PAUSED_FOR_KEY, paused_for_to_value(p)),
                None => {
                    store.delete(PAUSED_FOR_KEY);
                }
            }
            if let Err(e) = store.save() {
                log::error!("could not save {PAUSED_FOR_KEY}: {e}");
            }
        }
    }

    fn enabled_for(&self) -> Option<String> {
        use tauri_plugin_store::StoreExt;
        self.0
            .store("settings.json")
            .ok()
            .and_then(|store| store.get(ENABLED_FOR_KEY))
            .and_then(|v| v.as_str().map(str::to_string))
    }

    fn set_enabled_for(&self, subject: Option<&str>) {
        use tauri_plugin_store::StoreExt;
        if let Ok(store) = self.0.store("settings.json") {
            match subject {
                Some(s) => store.set(ENABLED_FOR_KEY, s),
                None => {
                    store.delete(ENABLED_FOR_KEY);
                }
            }
            if let Err(e) = store.save() {
                log::error!("could not save {ENABLED_FOR_KEY}: {e}");
            }
        }
    }

    fn service_endpoint(&self, api_url: &str) -> Option<String> {
        use tauri_plugin_store::StoreExt;
        self.0
            .store("settings.json")
            .ok()
            .and_then(|store| store.get(SERVICE_ENDPOINT_KEY))
            .and_then(|v| service_endpoint_from_value(&v, api_url))
    }

    fn set_service_endpoint(&self, api_url: &str, endpoint: &str) {
        use tauri_plugin_store::StoreExt;
        if let Ok(store) = self.0.store("settings.json") {
            store.set(
                SERVICE_ENDPOINT_KEY,
                service_endpoint_to_value(api_url, endpoint),
            );
            if let Err(e) = store.save() {
                log::error!("could not save {SERVICE_ENDPOINT_KEY}: {e}");
            }
        }
    }
}

/// `set_service_endpoint`'s wire format: the service address, with the API
/// address that named it, so a sign-in to another server never connects to
/// this one's service.
fn service_endpoint_to_value(api_url: &str, endpoint: &str) -> serde_json::Value {
    serde_json::json!({ "apiUrl": api_url, "endpoint": endpoint })
}

/// The inverse of [`service_endpoint_to_value`], for the API at `api_url`
/// only. `None` for another API, or for anything else in the file.
fn service_endpoint_from_value(value: &serde_json::Value, api_url: &str) -> Option<String> {
    if value.get("apiUrl")?.as_str()? != api_url {
        return None;
    }
    value.get("endpoint")?.as_str().map(str::to_string)
}

/// `paused_for`/`set_paused_for`'s wire format: the protocol number as
/// `settings.json` actually stores and reads it. Pulled out of
/// `StoreSyncMarkers` so the round trip is testable without a Tauri store —
/// see `pause_value_tests`.
fn paused_for_to_value(protocol: u32) -> serde_json::Value {
    serde_json::Value::from(protocol)
}

/// The inverse of [`paused_for_to_value`]. `None` for anything that is not a
/// small non-negative integer — a hand-edited or corrupted settings file —
/// rather than panicking or silently truncating it (`as u32` would).
fn paused_for_from_value(value: &serde_json::Value) -> Option<u32> {
    value.as_u64().and_then(|n| u32::try_from(n).ok())
}

#[cfg(test)]
mod pause_value_tests {
    use super::*;

    #[test]
    fn a_protocol_number_round_trips_through_the_stored_value() {
        for protocol in [0u32, 1, 42, u32::MAX] {
            let value = paused_for_to_value(protocol);
            assert_eq!(paused_for_from_value(&value), Some(protocol));
        }
    }

    #[test]
    fn a_value_that_is_not_a_small_non_negative_integer_is_not_a_protocol() {
        for bad in [
            serde_json::json!(-1),
            serde_json::json!("1"),
            serde_json::json!(null),
            serde_json::json!(1.5),
            serde_json::json!(u64::MAX),
        ] {
            assert_eq!(paused_for_from_value(&bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_service_endpoint_round_trips_for_its_own_api_only() {
        let value = service_endpoint_to_value("https://api.example", "https://ps.example");
        assert_eq!(
            service_endpoint_from_value(&value, "https://api.example").as_deref(),
            Some("https://ps.example")
        );
        assert_eq!(
            service_endpoint_from_value(&value, "https://other.example"),
            None
        );
    }

    #[test]
    fn a_damaged_service_endpoint_reads_as_none() {
        for bad in [
            serde_json::json!("https://ps.example"),
            serde_json::json!({ "apiUrl": "https://api.example" }),
            serde_json::json!({ "apiUrl": "https://api.example", "endpoint": 7 }),
            serde_json::json!({ "endpoint": "https://ps.example" }),
        ] {
            assert_eq!(
                service_endpoint_from_value(&bad, "https://api.example"),
                None,
                "{bad:?}"
            );
        }
    }
}

/// The real, `settings.json`-backed implementation of
/// `commands::DbPathStore`. Managed as `Arc<dyn commands::DbPathStore>`, so
/// `set_db_path`, `pending_db_move` and `setup`'s own launch-time
/// `apply_pending_move` call site all read and write the exact same store.
struct StoreDbPathStore(tauri::AppHandle);

impl commands::DbPathStore for StoreDbPathStore {
    fn pending_move(&self) -> Option<PathBuf> {
        use tauri_plugin_store::StoreExt;
        let store = self.0.store("settings.json").ok()?;
        let v = store.get(commands::PENDING_DB_MOVE_KEY)?;
        Some(PathBuf::from(v.as_str()?))
    }

    fn schedule_move(&self, target: &std::path::Path) {
        use tauri_plugin_store::StoreExt;
        if let Ok(store) = self.0.store("settings.json") {
            store.set(
                commands::PENDING_DB_MOVE_KEY,
                target.to_string_lossy().to_string(),
            );
            let _ = store.save();
        }
    }

    fn clear_pending_move(&self) {
        use tauri_plugin_store::StoreExt;
        if let Ok(store) = self.0.store("settings.json") {
            store.delete(commands::PENDING_DB_MOVE_KEY);
            let _ = store.save();
        }
    }

    fn commit_completed_move(&self, new_path: &std::path::Path) {
        use tauri_plugin_store::StoreExt;
        if let Ok(store) = self.0.store("settings.json") {
            store.set(
                identity::setting_key!("dbPath"),
                new_path.to_string_lossy().to_string(),
            );
            store.delete(commands::PENDING_DB_MOVE_KEY);
            let _ = store.save();
        }
    }
}

/// The id for this machine, generating one only when there is none.
///
/// Kept separate from the store so it is testable: the rule that matters is
/// that an existing id is never replaced. A new id on every launch would orphan
/// every running entry this device owns, and nothing would ever bank them again.
fn ensure_device_id(existing: Option<String>) -> String {
    existing
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string())
}

/// Tauri-managed state: this machine's stable id. See `ensure_device_id`.
pub struct DeviceId(pub String);

/// `SyncController::resume`, wired to the real app: whatever session is
/// stored (`None` for an install that never signed in, or one that signed
/// out) and the persisted protocol pause. Called once from `setup`, after the
/// database, `SyncController` and `AuthState` are all mounted — see the call
/// site for why it is spawned rather than awaited.
async fn resume_sync_at_launch(app: &tauri::AppHandle) -> Result<(), String> {
    use sync::controller::SyncMarkers as _;

    let db = app.state::<AppDb>();
    let sync = app.state::<sync::controller::SyncController>();
    let auth = app.state::<auth::AuthState>();

    let store = auth.store.clone();
    let session = auth::commands::blocking(move || store.load())
        .await
        .map_err(|e| e.to_string())?;
    let Some(session) = session else {
        return Ok(());
    };

    let paused_for = StoreSyncMarkers(app.clone()).paused_for();
    sync.resume(&db, auth.tokens.clone(), Some(&session), paused_for)
        .await
        .map(|_connected| ())
}

/// How often a device paused for its protocol asks the server whether it
/// takes it again.
const PAUSE_RECHECK: std::time::Duration = std::time::Duration::from_secs(60 * 60);

/// Runs for the app's lifetime: while sync is paused for this build's
/// protocol, every [`PAUSE_RECHECK`] it resumes as at launch, which asks the
/// server first and connects only once the server takes the protocol again.
/// So a server that learns to take an older app ends the pause by itself.
async fn end_a_protocol_pause_when_taken(app: &tauri::AppHandle) {
    loop {
        tokio::time::sleep(PAUSE_RECHECK).await;
        let sync = app.state::<sync::controller::SyncController>();
        if sync.latest_status().state != sync::controller::SyncState::Paused {
            continue;
        }
        if let Err(e) = resume_sync_at_launch(app).await {
            log::error!("sync: could not resume after a pause: {e}");
        }
    }
}

/// What a scheduled move that did not succeed outright came to, and —
/// critically — where the data actually is as a result. Distinct from
/// `db_error` on `AppliedMove`: either variant can coexist with a database
/// that opens perfectly well.
#[derive(Debug, Clone, PartialEq, Eq)]
enum MoveFailure {
    /// The file is safely back at `current`; `target` names only what could
    /// not be reached.
    KeptCurrent { target: PathBuf },
    /// The move back to `current` also failed (`db::RelocateError::stuck_at_target`),
    /// so the data is now at `target` whether or not it could be opened
    /// there — there is no `current` to fall back to any more. The app
    /// follows it: `AppliedMove::final_path` is `target`, and `setup`
    /// persists `knorky.dbPath = target` (`commit_completed_move`) rather
    /// than inventing a fresh, empty database at the old location, which is
    /// what opening `current` here would do.
    StuckAtTarget { target: PathBuf },
}

impl MoveFailure {
    fn target(&self) -> &std::path::Path {
        match self {
            MoveFailure::KeptCurrent { target } | MoveFailure::StuckAtTarget { target } => target,
        }
    }
}

/// What applying a deferred database move (or, when nothing was pending,
/// plainly opening the database) came to.
struct AppliedMove {
    opened: db::Opened,
    /// Where the database ended up: `target` on success or when stuck
    /// there, `current` otherwise.
    final_path: PathBuf,
    /// `None` when there was nothing pending, or it succeeded outright.
    /// Surfaced via `commands::db_move_result` (as a path and which of the
    /// two sentences to render, never a raw backend string) — see
    /// `commands::DbMoveResultView`.
    move_failure: Option<MoveFailure>,
    /// Set only when opening the database — wherever it ended up — failed.
    /// Surfaced via `commands::db_error`, exactly like an ordinary launch.
    db_error: Option<String>,
}

/// Applies `set_db_path`'s deferred move, if one is pending, before anything
/// else opens the database — so the move needs no in-session `AppDb::close`
/// (see `set_db_path` for why it was deferred).
///
/// Pure over paths — no `AppHandle` — so it is testable with a real temp
/// file, the same way the `db` module's and `db_handle.rs`'s own tests are; see
/// `deferred_move_tests`. The caller (`run`'s `setup`) owns everything
/// `AppHandle`-shaped: reading `target` from a `commands::DbPathStore` in the
/// first place, and persisting the outcome on it once this returns
/// (`persist_move_outcome`).
async fn apply_pending_move(
    current: &std::path::Path,
    target: Option<&std::path::Path>,
) -> AppliedMove {
    let Some(target) = target else {
        return open_at(current, None).await;
    };
    // Re-checked here, right before the move, not trusted from whenever
    // `set_db_path` scheduled it: a `knorky.db` (or a stale `-wal`/`-shm`)
    // can appear in the chosen folder at any point between scheduling and
    // this launch, and `db::relocate`'s `rename` would otherwise silently
    // replace or merge with it. `move_one` (`db/relocate.rs`) refuses the same thing
    // independently — belt and braces — but the user-facing message and the
    // decision to never touch `current` at all belong here, before anything
    // is attempted.
    if db::db_target_is_taken(target) {
        log::error!(
            "sync: refusing the deferred move to {} — a database file already exists there",
            target.display()
        );
        return open_at(
            current,
            Some(MoveFailure::KeptCurrent {
                target: target.to_path_buf(),
            }),
        )
        .await;
    }
    handle_relocate_result(db::relocate(current, target).await, current, target).await
}

/// What `apply_pending_move` does with whatever `db::relocate` came to —
/// split out so a test can drive it with a `RelocateError` built by hand
/// (in particular one with `stuck_at_target: true`), rather than needing a
/// real `relocate` call to land in that exact, hard-to-time branch.
async fn handle_relocate_result(
    result: Result<db::Opened, db::RelocateError>,
    current: &std::path::Path,
    target: &std::path::Path,
) -> AppliedMove {
    match result {
        // `relocate` already moved the sidecars and opened it there.
        Ok(opened) => AppliedMove {
            opened,
            final_path: target.to_path_buf(),
            move_failure: None,
            db_error: None,
        },
        Err(e) if e.stuck_at_target => {
            log::error!(
                "sync: could not finish moving the database to {}, and could not move it back \
                 either — {app} will use it at {} from now on: {e}",
                target.display(),
                target.display(),
                app = identity::APP_NAME,
            );
            // The data is at `target`, not `current` — there is nothing left
            // at `current` to fall back to, and opening (which, for a path
            // that does not exist, means *creating*) one there would hide
            // the real database behind a fresh empty one. Follow the data:
            // open `target` instead, which will likely show the same
            // refusal `relocate` just hit, now at the path that is actually
            // durable.
            open_at(
                target,
                Some(MoveFailure::StuckAtTarget {
                    target: target.to_path_buf(),
                }),
            )
            .await
        }
        Err(e) => {
            log::error!(
                "sync: could not finish moving the database to {}: {e}",
                target.display()
            );
            // `relocate` has already put the file back at `current` in this
            // branch (that is exactly what `!stuck_at_target` means), so
            // opening it here finds the same database that was always
            // there, not an empty one.
            open_at(
                current,
                Some(MoveFailure::KeptCurrent {
                    target: target.to_path_buf(),
                }),
            )
            .await
        }
    }
}

/// Opens `path`, carrying `move_failure` through unchanged. On failure, logs
/// the composed "could not finish, and could not even reopen the original"
/// diagnostic via `commands::reopen_failed_message` for the `KeptCurrent`
/// case — for the log only; the frontend gets `db_error`'s plain
/// open-failure message and, separately, `move_failure` rendered through
/// its own i18n sentence.
async fn open_at(path: &std::path::Path, move_failure: Option<MoveFailure>) -> AppliedMove {
    match db::open(path).await {
        Ok(opened) => AppliedMove {
            opened,
            final_path: path.to_path_buf(),
            move_failure,
            db_error: None,
        },
        Err(e) => {
            match &move_failure {
                Some(MoveFailure::KeptCurrent { target }) => log::error!(
                    "{}",
                    commands::reopen_failed_message(
                        &format!("could not move the database to {}", target.display()),
                        path,
                        &e,
                    )
                ),
                Some(MoveFailure::StuckAtTarget { target }) => log::error!(
                    "cannot open the database at {} either, after it was moved there and \
                     could not be moved back to where it was: {e}",
                    target.display()
                ),
                None => log::error!("cannot open database at {}: {e}", path.display()),
            }
            AppliedMove {
                opened: db::open_stand_in(),
                final_path: path.to_path_buf(),
                move_failure,
                db_error: Some(e),
            }
        }
    }
}

/// What `setup` does with `store` once `apply_pending_move` returns, given a
/// move was pending. Pure over the trait, so the one rule that matters —
/// `StuckAtTarget` commits `target`, the same as an outright success, never
/// `clear_pending_move` alone, which would leave `knorky.dbPath` naming a
/// location that no longer holds the data — is testable with a fake instead
/// of only reasoned about at the call site.
fn persist_move_outcome(
    store: &dyn commands::DbPathStore,
    move_failure: &Option<MoveFailure>,
    final_path: &std::path::Path,
) {
    match move_failure {
        None | Some(MoveFailure::StuckAtTarget { .. }) => store.commit_completed_move(final_path),
        Some(MoveFailure::KeptCurrent { .. }) => store.clear_pending_move(),
    }
}

#[cfg(test)]
mod deferred_move_tests {
    use super::*;
    use commands::DbPathStore as _;

    /// Two sibling directories inside one temp dir, both created — matching
    /// `set_db_path`'s own precondition that the target folder already
    /// exists (it calls `create_dir_all` before ever persisting a pending
    /// move).
    fn from_and_to() -> (tempfile::TempDir, std::path::PathBuf, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let from_dir = dir.path().join("from");
        let to_dir = dir.path().join("to");
        std::fs::create_dir_all(&from_dir).unwrap();
        std::fs::create_dir_all(&to_dir).unwrap();
        let from = from_dir.join(crate::identity::DB_FILE_NAME);
        let to = to_dir.join(crate::identity::DB_FILE_NAME);
        (dir, from, to)
    }

    /// A real (if schema-less) SQLite file at `path`, written with a plain
    /// connection rather than `db::open`, which would spawn actors that hold
    /// the file open across the move. These tests are about where the file
    /// ends up and what `apply_pending_move` reports; that data survives a
    /// move is the `db` module's `relocate` tests' job.
    fn seed(path: &std::path::Path) {
        rusqlite::Connection::open(path).unwrap();
    }

    /// `applied.move_failure`'s target, whichever variant it is — most
    /// assertions below only care that it names `to`, not which case.
    fn failure_target(applied: &AppliedMove) -> Option<&std::path::Path> {
        applied.move_failure.as_ref().map(MoveFailure::target)
    }

    #[tokio::test]
    async fn a_pending_move_relocates_the_file_before_opening_it() {
        let (_dir, from, to) = from_and_to();
        seed(&from);

        let applied = apply_pending_move(&from, Some(&to)).await;

        assert!(applied.move_failure.is_none(), "{:?}", applied.move_failure);
        assert!(applied.db_error.is_none(), "{:?}", applied.db_error);
        assert_eq!(applied.final_path, to);
        assert!(!from.exists(), "the file must have actually moved");
        assert!(to.exists());
    }

    #[tokio::test]
    async fn no_pending_move_just_opens_the_current_path() {
        let (_dir, from, _to) = from_and_to();
        seed(&from);

        let applied = apply_pending_move(&from, None).await;

        assert!(applied.move_failure.is_none());
        assert!(applied.db_error.is_none());
        assert_eq!(applied.final_path, from);
        assert!(from.exists(), "nothing pending must never move the file");
    }

    #[tokio::test]
    async fn a_failing_move_keeps_the_old_path_and_records_the_error() {
        let (_dir, from, to) = from_and_to();
        seed(&from);
        // Make the move itself fail at the file-system level — `to` is a
        // directory, not a file, so neither `rename` nor the copy fallback
        // `move_one` tries can land there — without ever touching `from`, so
        // the fallback reopen finds exactly the same healthy database that
        // was always there. (A refusal *inside* `open` instead — a bad
        // schema — would refuse the very same bytes wherever they end up,
        // including back at `from`; that is a real, different scenario, not
        // this one.)
        std::fs::create_dir(&to).unwrap();

        let applied = apply_pending_move(&from, Some(&to)).await;

        assert_eq!(
            failure_target(&applied),
            Some(to.as_path()),
            "the failure must name its target"
        );
        assert!(
            matches!(applied.move_failure, Some(MoveFailure::KeptCurrent { .. })),
            "{:?}",
            applied.move_failure
        );
        assert!(
            applied.db_error.is_none(),
            "the original database still opens fine"
        );
        assert_eq!(applied.final_path, from, "the old path is kept");
        assert!(from.exists(), "the data is still where the app expects it");
    }

    /// A `knorky.db` appears in the chosen folder sometime between
    /// `set_db_path` scheduling the move and this launch applying it.
    ///
    /// `move_one`'s own check (`db/relocate.rs`) would refuse this too, so this test
    /// pins the user-visible outcome rather than `apply_pending_move`'s
    /// re-check; `a_stale_wal_sidecar_at_the_target_also_blocks_the_move`
    /// pins the re-check.
    #[tokio::test]
    async fn a_target_that_appeared_after_scheduling_is_never_touched() {
        let (_dir, from, to) = from_and_to();
        // A real, openable database at `from` — not just any bytes: the
        // proof that it was never touched is that it *still opens fine*
        // afterwards (`db_error.is_none()`). If the move had gone ahead and
        // clobbered or merged it with whatever garbage is at `to` below, it
        // would no longer be a valid SQLite file and would fail to reopen.
        seed(&from);
        std::fs::write(&to, b"something that showed up later").unwrap();

        let applied = apply_pending_move(&from, Some(&to)).await;

        assert_eq!(failure_target(&applied), Some(to.as_path()));
        assert!(applied.db_error.is_none(), "{:?}", applied.db_error);
        assert_eq!(applied.final_path, from, "nothing was moved");
        assert!(from.exists(), "the source must still be there");
        assert_eq!(
            std::fs::read(&to).unwrap(),
            b"something that showed up later",
            "whatever was already at the target must survive untouched too"
        );
    }

    /// Pins `apply_pending_move`'s own `db_target_is_taken` re-check: the
    /// target holds only a stale `-wal` sidecar. `move_db_file` never looks
    /// at the *target's* sidecars, only the *source's* (`from` has none
    /// here), so without the re-check the move would "succeed" and leave the
    /// moved file next to a `-wal` from a different database's history.
    #[tokio::test]
    async fn a_stale_wal_sidecar_at_the_target_also_blocks_the_move() {
        let (_dir, from, to) = from_and_to();
        seed(&from);
        let mut stale_wal = to.clone().into_os_string();
        stale_wal.push("-wal");
        std::fs::write(&stale_wal, b"leftover").unwrap();

        let applied = apply_pending_move(&from, Some(&to)).await;

        assert_eq!(failure_target(&applied), Some(to.as_path()));
        assert_eq!(applied.final_path, from);
        assert!(from.exists(), "the source must be untouched");
        assert!(
            !to.exists(),
            "nothing was moved, so nothing may appear at the target either"
        );
    }

    // ---- the double failure: moved to the target, refused there, and the
    // move back also failed ----

    /// What `handle_relocate_result` does with `stuck_at_target: true`. The
    /// `RelocateError` is built by hand rather than through a real
    /// `relocate` call; the `db` tests'
    /// `after_open_refused_reports_stuck_when_the_move_back_also_fails`
    /// covers producing it.
    #[tokio::test]
    async fn a_relocate_stuck_at_the_target_is_followed_there_not_left_behind() {
        let (_dir, current, target) = from_and_to();
        // `current` deliberately does not exist: the whole point is that
        // `handle_relocate_result` must never create anything there.
        seed(&target); // a real, openable database — proof it opens at its new home
        let stuck = db::RelocateError {
            message: "could not reopen it, or move it back".into(),
            stuck_at_target: true,
        };

        let applied = handle_relocate_result(Err(stuck), &current, &target).await;

        assert_eq!(
            applied.final_path, target,
            "the data is followed, not abandoned"
        );
        assert!(
            applied.db_error.is_none(),
            "the database at the target opens fine here"
        );
        assert_eq!(
            applied.move_failure,
            Some(MoveFailure::StuckAtTarget {
                target: target.clone()
            })
        );
        assert!(!current.exists(), "nothing may be created at the old path");
    }

    /// The same branch, but the database also refuses to open at the target
    /// (the likely real-world case: the same refusal `relocate` already hit
    /// once) — `db_error` is set, at the *target*'s path, not a fresh empty
    /// database at `current`.
    #[tokio::test]
    async fn a_relocate_stuck_at_the_target_that_still_wont_open_reports_db_error_there() {
        let (_dir, current, target) = from_and_to();
        std::fs::write(&target, b"not a database").unwrap();
        let stuck = db::RelocateError {
            message: "the file is not a database".into(),
            stuck_at_target: true,
        };

        let applied = handle_relocate_result(Err(stuck), &current, &target).await;

        assert_eq!(applied.final_path, target);
        assert!(
            applied.db_error.is_some(),
            "the same refusal is expected again here"
        );
        assert_eq!(
            applied.move_failure,
            Some(MoveFailure::StuckAtTarget {
                target: target.clone()
            })
        );
        assert!(!current.exists());
    }

    #[test]
    fn persist_move_outcome_commits_the_target_when_stuck_there_not_just_clears_pending() {
        let store = FakeStore::default();
        let target = std::path::Path::new("/data/new").join(crate::identity::DB_FILE_NAME);
        let failure = Some(MoveFailure::StuckAtTarget {
            target: target.clone(),
        });

        persist_move_outcome(&store, &failure, &target);

        assert_eq!(
            store.committed(),
            Some(target),
            "the dbPath setting must follow the data"
        );
        assert!(
            !store.has_pending(),
            "the flag must not be left set forever"
        );
    }

    #[test]
    fn persist_move_outcome_only_clears_pending_when_current_was_kept() {
        let store =
            FakeStore::with_pending(&format!("/data/new/{}", crate::identity::DB_FILE_NAME));
        let failure = Some(MoveFailure::KeptCurrent {
            target: std::path::Path::new("/data/new").join(crate::identity::DB_FILE_NAME),
        });

        persist_move_outcome(
            &store,
            &failure,
            &std::path::Path::new("/data/old").join(crate::identity::DB_FILE_NAME),
        );

        assert_eq!(
            store.committed(),
            None,
            "nothing actually moved; there is nothing to commit"
        );
        assert!(!store.has_pending());
    }

    #[test]
    fn persist_move_outcome_commits_the_final_path_on_an_outright_success() {
        let store =
            FakeStore::with_pending(&format!("/data/new/{}", crate::identity::DB_FILE_NAME));
        let new_path = std::path::Path::new("/data/new").join(crate::identity::DB_FILE_NAME);

        persist_move_outcome(&store, &None, &new_path);

        assert_eq!(store.committed(), Some(new_path));
    }

    /// A minimal `commands::DbPathStore` fake, local to this module — a
    /// smaller sibling of `commands::set_db_path_tests::FakeDbPathStore`,
    /// kept separate rather than shared across the crate boundary between
    /// `lib.rs` and `commands.rs`'s private test module.
    #[derive(Default)]
    struct FakeStore {
        pending: std::sync::Mutex<Option<std::path::PathBuf>>,
        committed: std::sync::Mutex<Option<std::path::PathBuf>>,
    }

    impl FakeStore {
        fn with_pending(target: &str) -> Self {
            let store = Self::default();
            store.schedule_move(std::path::Path::new(target));
            store
        }

        fn has_pending(&self) -> bool {
            self.pending.lock().unwrap().is_some()
        }

        fn committed(&self) -> Option<std::path::PathBuf> {
            self.committed.lock().unwrap().clone()
        }
    }

    impl commands::DbPathStore for FakeStore {
        fn pending_move(&self) -> Option<std::path::PathBuf> {
            self.pending.lock().unwrap().clone()
        }

        fn schedule_move(&self, target: &std::path::Path) {
            *self.pending.lock().unwrap() = Some(target.to_path_buf());
        }

        fn clear_pending_move(&self) {
            *self.pending.lock().unwrap() = None;
        }

        fn commit_completed_move(&self, new_path: &std::path::Path) {
            *self.committed.lock().unwrap() = Some(new_path.to_path_buf());
            *self.pending.lock().unwrap() = None;
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // A second launch exits before it opens anything, and the running app
    // comes to the front, also from the tray. The plugin has to come first.
    #[cfg(desktop)]
    let builder = if crate::identity::enforces_single_instance() {
        builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            tray::show_main(app);
        }))
    } else {
        builder
    };
    #[cfg(desktop)]
    let builder = builder
        .plugin(startup::window_state())
        .plugin(startup::autostart())
        .plugin(startup::prevent_default())
        .plugin(tauri_plugin_notification::init());
    builder
        .plugin(
            tauri_plugin_log::Builder::default()
                // powersync traces every sync line it downloads, binary data
                // included, which floods the console and the log file.
                .level_for("powersync", log::LevelFilter::Debug)
                .build(),
        )
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::UpdateState::default())
        .setup(|app| {
            let dir = app.path().app_data_dir().expect("resolve app data dir");
            std::fs::create_dir_all(&dir).ok();
            // keymap.json lives here. On Windows this is the folder above; on
            // Linux it is another one, which nothing else creates.
            match app.path().app_config_dir() {
                Ok(config) => {
                    if let Err(e) = std::fs::create_dir_all(&config) {
                        log::warn!("could not create the config folder: {e}");
                    }
                }
                Err(e) => log::warn!("could not find the config folder: {e}"),
            }
            let (stored_db_path, db_overridden) = choose_db_path(
                cfg!(debug_assertions),
                std::env::var(DB_PATH_OVERRIDE_ENV).ok(),
                read_stored_db_path(app.handle()),
                dir.join(crate::identity::DB_FILE_NAME),
            );
            if db_overridden {
                log::warn!(
                    "{DB_PATH_OVERRIDE_ENV} is active (debug build): using {} and not saving it",
                    stored_db_path.display()
                );
            }
            if let Some(parent) = stored_db_path.parent() {
                std::fs::create_dir_all(parent).ok();
            }
            let db_path_store: std::sync::Arc<dyn commands::DbPathStore> =
                std::sync::Arc::new(StoreDbPathStore(app.handle().clone()));
            // An overridden run never applies (or clears) a pending move: that
            // belongs to the real database, not this scratch one.
            let pending_move = if db_overridden {
                None
            } else {
                db_path_store.pending_move()
            };
            // `open`/`relocate` spawn the SDK's actors, so this runs inside
            // Tauri's tokio runtime; setup itself is synchronous. Applying a
            // pending move here — before anything else has opened the
            // database — is what lets `set_db_path` defer a folder change to
            // the next launch instead of moving the file in-session (see
            // `apply_pending_move`'s doc for why it must be deferred at all).
            let applied = tauri::async_runtime::block_on(apply_pending_move(
                &stored_db_path,
                pending_move.as_deref(),
            ));
            app.manage(AppDb::new(applied.opened));
            app.manage(DbPath(Mutex::new(applied.final_path.clone())));
            app.manage(commands::DbSchemaAhead(migrations::schema_ahead(
                &applied.final_path,
            )));
            app.manage(db::DbError(Mutex::new(applied.db_error)));
            app.manage(commands::DbMoveResult(Mutex::new(
                applied
                    .move_failure
                    .as_ref()
                    .map(|f| commands::DbMoveResultView {
                        path: f.target().to_string_lossy().to_string(),
                        stuck: matches!(f, MoveFailure::StuckAtTarget { .. }),
                    }),
            )));
            // Attempted, whichever way it went — never retry a stale move on
            // a later launch. `persist_move_outcome` is also what decides
            // `StuckAtTarget` persists `target` (the data followed the
            // failure there) rather than merely clearing the flag, which
            // would leave `knorky.dbPath` naming `current` — a location that,
            // in that one case, no longer holds the data at all.
            if pending_move.is_some() {
                persist_move_outcome(
                    db_path_store.as_ref(),
                    &applied.move_failure,
                    &applied.final_path,
                );
            }
            app.manage(db_path_store);

            let stored_device_id = read_stored_device_id(app.handle());
            let device_id = ensure_device_id(stored_device_id.clone());
            // Only write back when the id was just generated, not on every launch.
            if stored_device_id.as_deref() != Some(device_id.as_str()) {
                persist_device_id(app.handle(), &device_id);
            }
            // Sync's lifecycle. Mounted unconditionally, like AuthState:
            // `rebuild_database` takes it, and it does nothing until signed in.
            app.manage(sync::controller::SyncController::new(
                device_id.clone(),
                std::sync::Arc::new(sync::controller::TauriSyncEvents(app.handle().clone())),
                std::sync::Arc::new(StoreSyncMarkers(app.handle().clone())),
            ));
            app.manage(DeviceId(device_id));
            // Sync accounts. Mounted unconditionally: an install that never
            // signs in never calls into it, but every command takes the state
            // and Tauri panics on unmanaged state.
            app.manage(auth::AuthState::default());
            app.manage(sql_bridge::SqlTransactions::default());
            // Resume sync at launch, now that the database is open, the
            // device id is settled, and sync's and auth's state are both
            // mounted. Spawned rather than awaited: `setup` must return
            // promptly, sign-in touches the keychain and the network, and a
            // launch with nothing to resume (never signed in, or signed in
            // without sync) must not wait on either. A failure is logged and
            // never fatal — the app is fully usable offline regardless.
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = resume_sync_at_launch(&handle).await {
                        log::error!("sync: could not resume at launch: {e}");
                    }
                    end_a_protocol_pause_when_taken(&handle).await;
                });
            }
            idle::spawn_idle_watcher(app.handle().clone());
            #[cfg(desktop)]
            app.handle()
                .plugin(tauri_plugin_global_shortcut::Builder::new().build())?;
            tray::setup(app)?;
            #[cfg(windows)]
            if let Some(win) = app.get_webview_window("main") {
                thumbbar::setup(&win);
            }
            #[cfg(desktop)]
            if let Some(win) = app.get_webview_window("main") {
                startup::restore_window(&win);
            }
            // The window starts hidden (tauri.conf.json), so it never shows
            // at its default place first, and stays in the tray when the app
            // started at sign-in.
            #[cfg(desktop)]
            if !startup::started_at_sign_in(std::env::args()) {
                tray::show_main(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Never closes the window itself: it goes to the tray, or the app
            // quits, which saves the open notes first.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                #[cfg(desktop)]
                startup::remember_window(window.app_handle());
                api.prevent_close();
                if tray::closes_to_tray(window.app_handle()) {
                    let _ = window.emit(NOTE_WINDOW_HIDDEN, ());
                    let _ = window.hide();
                } else {
                    tray::quit(window.app_handle());
                }
            }
            // Tauri has no event for minimising: it arrives as a resize.
            if let tauri::WindowEvent::Resized(_) = event {
                if window.is_minimized().unwrap_or(false) {
                    let _ = window.emit(NOTE_WINDOW_HIDDEN, ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            sql_bridge::sql_query,
            sql_bridge::sql_begin,
            sql_bridge::sql_run,
            sql_bridge::sql_commit,
            sql_bridge::sql_rollback,
            commands::set_overlay_badge,
            commands::set_tray_running,
            commands::quit_app,
            tray::notes_saved_for_quit,
            tray::set_tray_labels,
            commands::open_emoji_picker,
            commands::thumbbar_update,
            commands::get_db_path,
            commands::set_db_path,
            commands::pending_db_move,
            commands::db_error,
            commands::db_schema_ahead,
            commands::reveal_db_file,
            commands::set_aside_newer_db,
            commands::restart_app,
            commands::db_move_result,
            commands::device_id,
            commands::wipe_all_data,
            commands::rebuild_database,
            commands::open_keymap_file,
            fonts::list_system_fonts,
            commands::secret_get,
            commands::secret_set,
            commands::secret_delete,
            commands::list_backup_files,
            commands::write_backup_file,
            commands::write_backup_bytes,
            commands::delete_backup_files,
            update::update_status,
            update::update_check,
            update::update_download,
            update::update_install,
            update::take_update_marker,
            server_clock::server_clock_sample,
            auth::commands::auth_status,
            auth::commands::auth_refresh,
            auth::commands::auth_sign_in,
            auth::commands::auth_sign_out,
            sync::commands::sync_prepare,
            sync::commands::sync_enable,
            sync::commands::sync_disable,
            sync::commands::sync_reset,
            sync::commands::sync_status,
            sync::commands::sync_diagnostics,
            sync::commands::sync_first_sync_pending,
            sync::commands::sync_rejections,
            sync::commands::sync_dismiss_rejection,
            sync::commands::sync_restore_rejection,
            sync::commands::sync_history,
            sync::commands::sync_delete_account_data,
            sync::commands::sync_delete_account,
            sync::commands::sync_mcp_resource,
            sync::commands::sync_integrations,
            sync::commands::sync_clear_pause,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod device_id_tests {
    use super::*;

    #[test]
    fn a_generated_device_id_is_stable() {
        // ensure_device_id returns the value it was given, and generates only when
        // there is none — a fresh id every launch would orphan every running entry.
        assert_eq!(ensure_device_id(Some("kept".into())), "kept");
        let made = ensure_device_id(None);
        assert!(!made.is_empty());
        assert_eq!(ensure_device_id(Some(made.clone())), made);
    }

    #[test]
    fn blank_or_whitespace_only_counts_as_no_id() {
        // A store that holds an empty string (e.g. a half-written settings file)
        // must not be mistaken for a real, kept id.
        let made = ensure_device_id(Some("   ".into()));
        assert!(!made.trim().is_empty());
        assert_ne!(made, "   ");
    }

    #[test]
    fn a_literal_empty_string_also_counts_as_no_id() {
        // Distinct from the whitespace case above: a settings store can hold ""
        // outright (a freshly-initialised key, not just a half-written one).
        let made = ensure_device_id(Some(String::new()));
        assert!(!made.is_empty());
    }
}
