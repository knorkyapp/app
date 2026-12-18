//! The local database: opening it under PowerSync, the schema, moving the
//! file, and the two resets. The app's own reads and writes are built in the
//! frontend (`src/storage/sql/`) and run through `sql_bridge`.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{SecondsFormat, Utc};
use powersync::env::PowerSyncEnvironment;
use powersync::{ConnectionPool, PowerSyncDatabase};
use rusqlite::Connection;
#[cfg(test)]
use uuid::Uuid;

mod relocate;
mod reset;
mod schema;
pub(crate) mod sql;

pub use relocate::{db_target_is_taken, move_db_file, relocate, set_aside, RelocateError};
pub use reset::{
    rebuild_database, refuse_if_schema_ahead, wipe_all_data, wipe_synced_data, SYNC_ACTIVE_WIPE,
};
pub use schema::stamp_baseline;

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

/// The current full schema: sync reads the synced tables' columns from it
/// (`sync::schema`), and the web app builds its tables from it. The desktop
/// builds its file through the migrations instead; `migrations.rs` tests that
/// both arrive at the same tables.
pub(crate) const SCHEMA: &str = include_str!("../../../src/storage/schema.sql");

pub(crate) fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

#[cfg(test)]
fn new_id() -> String {
    Uuid::new_v4().to_string()
}

/// An open database. The SDK starts its sync tasks on `connect` and ends them
/// on `disconnect`; the file is released once every clone of `db` is dropped.
pub struct Opened {
    pub db: PowerSyncDatabase,
    /// Whether sync may connect: `false` for the stand-in
    /// ([`open_stand_in`]), which has nothing to sync.
    pub syncs: bool,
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
    let env =
        PowerSyncEnvironment::custom(reqwest::Client::new(), pool, PowerSyncEnvironment::tokio());
    let db = PowerSyncDatabase::new(env, crate::sync::schema::database_schema());
    // The SDK initialises lazily on the first lease. Take one now so a failure
    // there is reported by `open`, where the launch can show it, and not by
    // whichever command happens to run first.
    let writer = db.writer().await.map_err(|e| e.to_string())?;
    // Rows an older build downloaded for a table it did not know yet: taken
    // over before sync connects, or the tables would never see them.
    crate::sync::untyped::adopt(&writer)?;
    // Column values an older build downloaded into `_extra`, for the same
    // reason (`migrations::OlderBuilds::CanOpen`).
    crate::sync::extra_columns::adopt(&writer)?;
    drop(writer);
    Ok(Opened { db, syncs: true })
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
/// the frontend shows the error instead of the app. No migrations run and sync
/// never connects — there is nothing to sync and nothing to close.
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
        PowerSyncEnvironment::tokio(),
    );
    Opened {
        db: PowerSyncDatabase::new(env, crate::sync::schema::database_schema()),
        syncs: false,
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
