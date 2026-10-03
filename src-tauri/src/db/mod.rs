//! The local database: opening it under PowerSync, and every read and write
//! the commands make. One file per topic; this one holds what they share.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{SecondsFormat, Utc};
use powersync::env::PowerSyncEnvironment;
use powersync::{ConnectionPool, PowerSyncDatabase};
use rusqlite::Connection;
use uuid::Uuid;

mod clients;
mod entries;
mod invoice_exports;
mod projects;
mod relocate;
mod reset;
mod saved_views;
mod schema;
mod search;
mod set_clause;
pub(crate) mod sql;
mod tags;
mod task_links;
mod tasks;
mod workspaces;

pub use clients::{
    archive_client, create_client, delete_client, list_all_clients, list_clients, update_client,
};
pub use entries::{
    claim_running_entry, create_entry, delete_entry, get_running_entries, list_entries,
    list_entries_by_task, set_entry_duration, start_timer, stop_timer, update_entry,
};
pub use invoice_exports::{create_invoice_export, list_invoice_exports};
pub use projects::{
    archive_project, create_project, list_all_projects, list_projects, update_project,
};
pub use relocate::{db_target_is_taken, move_db_file, relocate, RelocateError};
pub use reset::{rebuild_database, wipe_all_data, wipe_synced_data, SYNC_ACTIVE_WIPE};
pub use saved_views::{create_saved_view, delete_saved_view, list_saved_views, update_saved_view};
pub use schema::{apply_baseline_schema, backfill_legacy_goals};
pub use search::search;
pub use tags::{archive_tag, create_tag, delete_tag, list_all_tags, list_tags, update_tag};
pub use task_links::{
    create_task_from_issue, get_task_link, get_task_link_by_external, link_task, list_task_links,
};
pub use tasks::{create_task, list_tasks, set_task_done, update_task, update_tasks};
pub use workspaces::{
    archive_workspace, create_workspace, delete_workspace, list_all_workspaces, list_workspaces,
    update_workspace,
};

/// Tauri-managed state: the current on-disk path of the database file.
pub struct DbPath(pub Mutex<PathBuf>);

/// Tauri-managed state: why the database could not be opened, if it could not.
/// `None` on a healthy launch. The window still opens so the user can read it.
pub struct DbError(pub Mutex<Option<String>>);

impl DbError {
    /// The reason to show the user, or `None` when the database opened.
    pub fn reason(&self) -> Option<String> {
        match self.0.lock() {
            Ok(g) => g.clone(),
            // A poisoned lock means something panicked while holding it. `None`
            // would read as "the database is fine" and let the app mount over a
            // connection nobody can vouch for — the least safe default for a
            // flag whose whole job is to prevent exactly that.
            Err(poisoned) => Some(format!(
                "{app} lost track of whether its database opened ({poisoned}). \
                 Your data has not been changed. Please restart {app}.",
                app = crate::identity::APP_NAME,
            )),
        }
    }
}

/// `pub(crate)` for `migrations.rs`'s drift test, which hashes this text so that
/// changing it without bumping `BASELINE_REVISION` fails the build.
pub(crate) const SCHEMA: &str = include_str!("../../../src/storage/schema.sql");

/// Test-only clock seam. `now_iso` is called from three dozen places in this
/// module; threading a clock argument through all of them would change every
/// production signature for the tests' benefit, so the seam is a thread-local
/// instead. The test harness gives each test its own thread, so one test's
/// frozen clock is invisible to every other, and nothing outside `cfg(test)`
/// can reach it.
///
/// Without this, `now_iso`'s millisecond resolution makes every
/// "an unchanged save does not bump `updated_at`" assertion pass *vacuously*
/// whenever both writes land in the same millisecond — and its mirror,
/// `assert_ne!`, a latent flake on a fast machine.
#[cfg(test)]
mod test_clock {
    use std::cell::Cell;

    thread_local! {
        static NOW_MS: Cell<Option<i64>> = const { Cell::new(None) };
    }

    /// Freeze this thread's clock. Returns nothing: `tick` is the only way to
    /// move it, so a test cannot accidentally depend on the wall clock again.
    pub fn freeze() {
        NOW_MS.with(|c| c.set(Some(1_767_225_600_000))) // 2026-01-01T00:00:00Z
    }

    /// Move the frozen clock a minute on, so a write that should not happen is
    /// visible when it does.
    pub fn tick() {
        NOW_MS.with(|c| c.set(Some(c.get().expect("tick without freeze") + 60_000)))
    }

    pub fn current() -> Option<i64> {
        NOW_MS.with(|c| c.get())
    }
}

pub(crate) fn now_iso() -> String {
    #[cfg(test)]
    if let Some(ms) = test_clock::current() {
        return chrono::DateTime::from_timestamp_millis(ms)
            .expect("frozen clock out of range")
            .to_rfc3339_opts(SecondsFormat::Millis, true);
    }
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn new_id() -> String {
    Uuid::new_v4().to_string()
}

/// The id of a row whose identity *is* its pair of foreign keys.
///
/// Deriving rather than generating is deliberate: two devices writing the same
/// pair produce the same id, so sync merges them instead of creating a
/// duplicate. Changing this format changes every existing row's identity — do
/// not, without a migration that rewrites them.
fn pair_id(left: &str, right: &str) -> String {
    format!("{left}:{right}")
}

/// An open database and the SDK's upload and download actors running for it.
///
/// The actors hold the connection pool too, so the file is only released once
/// every clone of `db` is dropped *and* these tasks have ended. See
/// `db_handle::AppDb::close`.
pub struct Opened {
    pub db: PowerSyncDatabase,
    pub tasks: Vec<tokio::task::JoinHandle<()>>,
}

/// Open (or create) the database at `path` under PowerSync, and bring the
/// schema up to date. One writer, five readers opened `query_only`.
///
/// Must be called inside a tokio runtime: the SDK's upload and download actors
/// are spawned here. They idle until something calls `connect()`.
///
/// The busy timeout is the pool's own: `ConnectionPool::open` sets 30 s on the
/// writer, so two Knorky processes pointed at the same file — a second window,
/// or the old process still shutting down — wait for the lock instead of
/// failing the launch.
pub async fn open<P: AsRef<Path>>(path: P) -> Result<Opened, String> {
    let path = path.as_ref();
    check_usable(path)?;
    PowerSyncEnvironment::powersync_auto_extension().map_err(|e| e.to_string())?;
    let pool = ConnectionPool::open(path).map_err(|e| e.to_string())?;
    // Knorky's own migrations run before PowerSync initialises its tables, on
    // the pool's writer directly: a file `migrate` refuses (a newer schema, a
    // pre-baseline file) is then refused before the SDK has written anything
    // into it. No actors exist yet, so on that error the pool is dropped right
    // here and the file is released at once — `relocate` relies on that to move
    // it back.
    init(&*pool.writer().await)?;
    let env = PowerSyncEnvironment::custom(
        reqwest::Client::new(),
        pool,
        PowerSyncEnvironment::tokio_timer(),
    );
    let db = PowerSyncDatabase::new(env, crate::sync::schema::database_schema());
    // The SDK initialises lazily on the first lease. Take one now so a failure
    // there is reported by `open`, where the launch can show it, and not by
    // whichever command happens to run first.
    drop(db.writer().await.map_err(|e| e.to_string())?);
    let tasks = db.async_tasks().spawn_with_tokio();
    Ok(Opened { db, tasks })
}

/// Refuse a file SQLite cannot use, in SQLite's own words.
///
/// The SDK's pool reports such a file only by result-code name ("... failed
/// with NOTADB"); the error screen should say "file is not a database". A
/// plain connection reads the schema once and is closed again before the pool
/// opens. The busy timeout is there so another Knorky process holding the
/// file briefly does not fail the launch.
fn check_usable(path: &Path) -> Result<(), String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(()))
        .map_err(|e| e.to_string())
}

/// An empty in-memory database for the "database could not be opened" screen.
///
/// Every command takes `State<AppDb>`, and Tauri panics on unmanaged state, so
/// a failed open must still leave something mounted. Nothing is written here:
/// the frontend shows the error instead of the app. No migrations run and no
/// actors are spawned — there is nothing to sync and nothing to close.
pub fn open_stand_in() -> Opened {
    // `prepare_writer` installs PowerSync's update hook, which needs the core
    // extension registered. If SQLite cannot even open an in-memory database,
    // there is no error screen to fall back to.
    PowerSyncEnvironment::powersync_auto_extension()
        .expect("register the PowerSync core extension");
    let conn = Connection::open_in_memory().expect("open an in-memory SQLite database");
    let env = PowerSyncEnvironment::custom(
        reqwest::Client::new(),
        ConnectionPool::single_connection(conn),
        PowerSyncEnvironment::tokio_timer(),
    );
    Opened {
        db: PowerSyncDatabase::new(env, crate::sync::schema::database_schema()),
        tasks: Vec::new(),
    }
}

fn init(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|e| e.to_string())?;
    crate::migrations::migrate(conn)?;
    Ok(())
}

/// `init` is private; `migrations.rs`'s tests live in a different module and
/// need to build a real database to exercise the baseline check against, so
/// this exposes exactly that and nothing else.
#[cfg(test)]
pub fn init_for_test(conn: &Connection) -> Result<(), String> {
    init(conn)
}

/// Run `f` inside a SQL SAVEPOINT, so a failure partway through rolls back only
/// this group of statements. `Connection::unchecked_transaction` cannot be used
/// here: `update_task` also runs as part of `update_tasks`' own transaction, and
/// SQLite rejects a nested `BEGIN`. A SAVEPOINT is the primitive that actually
/// nests, whether or not `conn` is already inside a transaction.
///
/// `pub(crate)`: `sync::backfill::queue_backfill` needs the same
/// all-or-nothing guarantee around its per-table inserts.
pub(crate) fn with_savepoint<T>(
    conn: &Connection,
    name: &str,
    f: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    conn.execute_batch(&format!("SAVEPOINT {name}"))
        .map_err(|e| e.to_string())?;
    match f() {
        Ok(value) => match conn.execute_batch(&format!("RELEASE SAVEPOINT {name}")) {
            Ok(()) => Ok(value),
            Err(release_err) => {
                // Every foreign key in schema.sql is `DEFERRABLE INITIALLY
                // DEFERRED`, so a violation from an earlier statement in `f`
                // surfaces only now, at RELEASE, instead of at the statement
                // that caused it. Without rolling back here, the transaction
                // this SAVEPOINT opened stays open on the connection for the
                // rest of the session: later writes on it are invisible to
                // readers and lost if the process exits, and the next call
                // that opens its own transaction fails with "cannot start a
                // transaction within a transaction".
                let _ = conn.execute_batch(&format!(
                    "ROLLBACK TO SAVEPOINT {name}; RELEASE SAVEPOINT {name};"
                ));
                Err(release_err.to_string())
            }
        },
        Err(err) => {
            // Best-effort cleanup: the original error is what the caller needs to see.
            let _ = conn.execute_batch(&format!(
                "ROLLBACK TO SAVEPOINT {name}; RELEASE SAVEPOINT {name};"
            ));
            Err(err)
        }
    }
}

#[cfg(test)]
mod tests;
