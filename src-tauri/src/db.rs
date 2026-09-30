use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{SecondsFormat, Utc};
use powersync::env::PowerSyncEnvironment;
use powersync::{ConnectionPool, PowerSyncDatabase};
use rusqlite::{Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::models::*;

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

/// The files SQLite keeps beside a WAL-mode database: `<name>-wal`, `<name>-shm`.
const SIDECAR_SUFFIXES: [&str; 2] = ["-wal", "-shm"];

fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// Whether `path` — or a `-wal`/`-shm` left beside it — already exists. A stale
/// sidecar at the target would be read as part of whatever file is moved in.
pub fn db_target_is_taken(path: &Path) -> bool {
    path.exists() || SIDECAR_SUFFIXES.iter().any(|s| sidecar(path, s).exists())
}

/// Move one file, falling back to copy+remove across filesystems/drives.
///
/// Refuses outright when `new` already exists, rather than attempting the
/// move at all: `rename` silently *replaces* an existing destination (on
/// every platform this runs on), which would merge or clobber whatever is
/// there. The caller (`move_db_file`, and above it `apply_pending_move` at
/// launch) is expected to have already refused a taken target — this is the
/// second, independent check for the same rule, in case a file appeared
/// between that check and this call.
fn move_one(current: &Path, new: &Path) -> Result<(), String> {
    if new.exists() {
        return Err(format!(
            "{} already exists; refusing to overwrite it.",
            new.display()
        ));
    }
    if std::fs::rename(current, new).is_ok() {
        return Ok(());
    }
    std::fs::copy(current, new).map_err(|e| e.to_string())?;
    std::fs::remove_file(current).ok();
    Ok(())
}

/// Move the database file and, when they exist, its `-wal` and `-shm`
/// sidecars — a WAL-mode database is those files together. If any part fails
/// to move, the parts already moved are moved back and the error returned.
pub fn move_db_file(current: &Path, new: &Path) -> Result<(), String> {
    let mut parts = vec![(current.to_path_buf(), new.to_path_buf())];
    for suffix in SIDECAR_SUFFIXES {
        let from = sidecar(current, suffix);
        if from.exists() {
            parts.push((from, sidecar(new, suffix)));
        }
    }
    for (i, (from, to)) in parts.iter().enumerate() {
        if let Err(e) = move_one(from, to) {
            for (back_from, back_to) in parts[..i].iter().rev() {
                move_one(back_to, back_from).ok();
            }
            return Err(e);
        }
    }
    Ok(())
}

/// Why `relocate` could not open the database at `new_path`, and — critically
/// — where the file actually is as a result.
#[derive(Debug, Clone)]
pub struct RelocateError {
    pub message: String,
    /// `true` when the move back to `current` also failed, after `open`
    /// already refused the file at `new_path`: the file is still at
    /// `new_path`, not `current`. The caller must follow the data there —
    /// never open (which, for a path that does not exist, means *create*) a
    /// fresh, empty database at `current`, believing nothing happened.
    /// `false` for every other failure: the forward move itself failing (in
    /// which case nothing moved), or `open` refusing but the move back
    /// succeeding (the ordinary case, where `current` is exactly as it was).
    pub stuck_at_target: bool,
}

impl std::fmt::Display for RelocateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for RelocateError {}

fn relocate_error(message: impl Into<String>) -> RelocateError {
    RelocateError {
        message: message.into(),
        stuck_at_target: false,
    }
}

/// Move the database to `new_path` and open it there, putting it back if the
/// open is refused.
///
/// `open` can refuse a file outright (a schema version this build does not
/// understand, a corrupt file). Without the move back, the caller is left with
/// the data at `new_path` while the app still believes — and, on the next
/// launch, still reads — `current`: it would create a fresh empty database
/// there and the real one would be effectively lost. Nothing is deleted on
/// either path; the file only ever changes location — except in the one case
/// neither this function nor its caller can undo: the move back itself
/// failing too, which `RelocateError::stuck_at_target` reports rather than
/// hides.
pub async fn relocate(current: &Path, new_path: &Path) -> Result<Opened, RelocateError> {
    move_db_file(current, new_path).map_err(relocate_error)?;
    match open(new_path).await {
        Ok(opened) => Ok(opened),
        Err(e) => Err(after_open_refused(current, new_path, e)),
    }
}

/// The second half of `relocate`, once `open(new_path)` has already refused
/// the file: try to move it back, and report the whole outcome. A separate
/// function so a test can drive the move back *also* failing
/// deterministically, by handing it a `current` that is already reoccupied,
/// instead of racing `open`'s async I/O to plant a file there.
fn after_open_refused(current: &Path, new_path: &Path, open_err: String) -> RelocateError {
    match move_db_file(new_path, current) {
        Ok(()) => relocate_error(open_err),
        Err(back) => RelocateError {
            message: format!(
                "{open_err} The database could also not be moved back to {}: {back} \
                 It is now at {}.",
                current.display(),
                new_path.display()
            ),
            stuck_at_target: true,
        },
    }
}

/// `pub(crate)` for `migrations.rs`'s drift test, which hashes this text so that
/// changing it without bumping `BASELINE_REVISION` fails the build.
pub(crate) const SCHEMA: &str = include_str!("../../src/storage/schema.sql");

/// Test-only clock seam. `now_iso` is called from three dozen places in this
/// file; threading a clock argument through all of them would change every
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

/// Migration 1: the baseline schema.
///
/// Rust around the schema batch rather than plain SQL, because the ordering is
/// load-bearing. Before the batch: a legacy database's `tasks` table lacks
/// `parent_id`, and the schema's `CREATE INDEX` on it would abort the whole
/// batch. After the batch: a brand-new database had no `tasks` table to repair
/// before it — the second call is what keeps both shapes converging on the
/// canonical schema.
///
/// At 0.0.1 this is frozen and the `ensure_*` helpers below it can be deleted;
/// until then they are the only thing that repairs a developer's older file.
pub fn apply_baseline_schema(conn: &Connection) -> Result<(), String> {
    ensure_task_parent_column(conn)?;
    conn.execute_batch(SCHEMA).map_err(|e| e.to_string())?;
    ensure_task_parent_column(conn)?;
    ensure_saved_view_mode_column(conn)?;
    ensure_client_lexware_columns(conn)?;
    backfill_legacy_goals(conn)?;
    // Stamped here rather than in the runner, because this function *is* the
    // baseline: whatever edition of schema.sql it just applied is the edition
    // this file now holds.
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS baseline_revision (revision INTEGER NOT NULL);
         DELETE FROM baseline_revision;",
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO baseline_revision (revision) VALUES (?1)",
        [crate::migrations::BASELINE_REVISION],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// One-time conversion of the pre-list goal columns into `client_goals` rows.
///
/// INSERT/UPDATE are DML and work on an existing database — only DDL is out of
/// reach here, which is why the goal list lives in its own table at all. Nulling
/// the source columns is what makes this idempotent; the NOT EXISTS guard means
/// a user who already created goals by hand never gets duplicates.
pub fn backfill_legacy_goals(conn: &Connection) -> Result<(), String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, goal_min_minutes, goal_desired_minutes FROM clients
             WHERE (goal_min_minutes IS NOT NULL OR goal_desired_minutes IS NOT NULL)
               AND NOT EXISTS (SELECT 1 FROM client_goals g WHERE g.client_id = clients.id)",
        )
        .map_err(|e| e.to_string())?;
    let rows: Vec<(String, Option<i64>, Option<i64>)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    drop(stmt);

    let now = now_iso();
    for (client_id, min, desired) in rows {
        // Per-client atomicity: either both goal INSERTs and the nulling UPDATE
        // land, or none do. Without this, a mid-client crash/IO error commits the
        // first INSERT (autocommit), and the NOT EXISTS guard above then treats
        // that client as already converted forever — silently dropping the rest.
        //
        // A SAVEPOINT rather than a transaction, because migration 1 calls this
        // from inside the runner's transaction and SQLite rejects a nested
        // BEGIN. A savepoint nests *and* behaves like a transaction at the top
        // level, so the guarantee above holds on both call paths.
        conn.execute_batch("SAVEPOINT backfill_client")
            .map_err(|e| e.to_string())?;
        let converted = convert_one_client(conn, &client_id, [min, desired], &now);
        match converted {
            Ok(()) => conn
                .execute_batch("RELEASE backfill_client")
                .map_err(|e| e.to_string())?,
            Err(e) => {
                // ROLLBACK TO undoes the work but keeps the savepoint on the
                // stack, so it still has to be released or the enclosing
                // transaction cannot commit.
                conn.execute_batch("ROLLBACK TO backfill_client; RELEASE backfill_client;")
                    .map_err(|e2| format!("{e} (and rolling back failed: {e2})"))?;
                return Err(e);
            }
        }
    }
    Ok(())
}

/// The body of one client's conversion, split out so the caller can wrap it in
/// a savepoint and undo the whole of it on the first error.
fn convert_one_client(
    conn: &Connection,
    client_id: &str,
    minutes: [Option<i64>; 2],
    now: &str,
) -> Result<(), String> {
    for m in minutes.into_iter().flatten() {
        conn.execute(
            "INSERT INTO client_goals (id, client_id, label, minutes, created_at, updated_at, deleted_at)
             VALUES (?1, ?2, '', ?3, ?4, ?4, NULL)",
            rusqlite::params![new_id(), client_id, m, now],
        )
        .map_err(|e| e.to_string())?;
    }
    conn.execute(
        "UPDATE clients SET goal_min_minutes = NULL, goal_desired_minutes = NULL WHERE id = ?1",
        [client_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Additive repair for databases created before task grouping: CREATE TABLE IF
/// NOT EXISTS never touches an existing table, so a pre-grouping database is
/// missing the `parent_id` column. Detected here and added in place — the one
/// DDL SQLite allows on a live table without a migration system.
fn ensure_task_parent_column(conn: &Connection) -> Result<(), String> {
    let tasks_present: bool = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tasks'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0)
        == 1;
    if !tasks_present {
        return Ok(()); // brand-new database: SCHEMA creates the column itself
    }
    let has_column: bool = conn
        .prepare("PRAGMA table_info(tasks)")
        .map_err(|e| e.to_string())?
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .any(|name| name.as_deref() == Ok("parent_id"));
    if !has_column {
        conn.execute_batch("ALTER TABLE tasks ADD COLUMN parent_id TEXT REFERENCES tasks(id)")
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Additive repair for databases created before saved views carried a report
/// mode. Unlike `ensure_task_parent_column` this only has to run *after* the
/// schema batch: no index or later statement references `mode`, so a legacy
/// database missing the column cannot abort the batch — and a brand-new
/// database gets the column from `CREATE TABLE` itself.
fn ensure_saved_view_mode_column(conn: &Connection) -> Result<(), String> {
    let has_column: bool = conn
        .prepare("PRAGMA table_info(saved_views)")
        .map_err(|e| e.to_string())?
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .any(|name| name.as_deref() == Ok("mode"));
    if !has_column {
        // The default is what makes the backfill correct rather than merely
        // valid: every view that predates this column was saved from Overview.
        conn.execute_batch(
            "ALTER TABLE saved_views ADD COLUMN mode TEXT NOT NULL DEFAULT 'overview'",
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Additive repair for databases created before clients carried a Lexware
/// contact and a tax treatment. Same shape as `ensure_saved_view_mode_column`:
/// `CREATE TABLE IF NOT EXISTS` never touches an existing table, so a legacy
/// database is missing all three columns while a brand-new one gets them from
/// the schema batch itself.
///
/// The defaults are what make the backfill correct rather than merely valid:
/// every client that predates these columns bills the normal German case.
fn ensure_client_lexware_columns(conn: &Connection) -> Result<(), String> {
    let existing: Vec<String> = conn
        .prepare("PRAGMA table_info(clients)")
        .map_err(|e| e.to_string())?
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;

    let additions = [
        (
            "lexware_contact_id",
            "ALTER TABLE clients ADD COLUMN lexware_contact_id TEXT",
        ),
        (
            "tax_type",
            "ALTER TABLE clients ADD COLUMN tax_type TEXT NOT NULL DEFAULT 'net'",
        ),
        (
            "tax_rate_percentage",
            "ALTER TABLE clients ADD COLUMN tax_rate_percentage REAL NOT NULL DEFAULT 19",
        ),
    ];
    for (column, ddl) in additions {
        if !existing.iter().any(|name| name == column) {
            conn.execute_batch(ddl).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// ---- row mappers ----

fn map_workspace(row: &Row) -> rusqlite::Result<Workspace> {
    Ok(Workspace {
        id: row.get("id")?,
        name: row.get("name")?,
        color: row.get("color")?,
        icon: row.get("icon")?,
        organization_id: row.get("organization_id")?,
        hourly_rate_cents: row.get("hourly_rate_cents")?,
        currency: row.get("currency")?,
        sort_order: row.get("sort_order")?,
        archived: row.get::<_, i64>("archived")? != 0,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

fn map_client(row: &Row) -> rusqlite::Result<Client> {
    Ok(Client {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        name: row.get("name")?,
        color: row.get("color")?,
        icon: row.get("icon")?,
        hourly_rate_cents: row.get("hourly_rate_cents")?,
        currency: row.get("currency")?,
        lexware_contact_id: row.get("lexware_contact_id")?,
        tax_type: row.get("tax_type")?,
        tax_rate_percentage: row.get("tax_rate_percentage")?,
        goals: Vec::new(),
        archived: row.get::<_, i64>("archived")? != 0,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

/// A client's goals, ascending by minutes — the order every caller expects.
/// `deleted_at IS NULL` because a removed goal is soft-deleted, so sync can
/// express the removal; it must still be invisible to everything above.
fn load_goals(conn: &Connection, client_id: &str) -> Result<Vec<ClientGoal>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, client_id, label, minutes FROM client_goals \
             WHERE client_id = ?1 AND deleted_at IS NULL ORDER BY minutes ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([client_id], |row| {
            Ok(ClientGoal {
                id: row.get(0)?,
                client_id: row.get(1)?,
                label: row.get(2)?,
                minutes: row.get(3)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// The id a submitted goal actually claims, or `None` for a brand-new row.
///
/// An empty id means "brand new", not "the row whose id is the empty string":
/// `ClientGoal.id` is a `String` with a serde default, so the form sends "" for a
/// row the user just added. Normalising here as well as in `update_client` is
/// belt and braces — two new goals in one save would otherwise both insert id ""
/// and collide on `client_goals.id`, rejecting the whole save.
fn submitted_id(g: &NewClientGoal) -> Option<&str> {
    g.id.as_deref().filter(|s| !s.is_empty())
}

/// Apply the submitted goal list to what is stored: update the goals that came
/// back with an id, insert the ones that did not, and soft-delete the ones the
/// user removed. Goals keep their ids across saves: deleting and reinserting
/// them with fresh ids is harmless on one device, but makes two syncing devices
/// double a client's goals on every save.
///
/// A savepoint, not a transaction: the callers (`create_client`,
/// `update_client`) may already be inside one, and SQLite rejects a nested BEGIN.
fn replace_goals(
    conn: &Connection,
    client_id: &str,
    goals: &[NewClientGoal],
    now: &str,
) -> Result<(), String> {
    with_savepoint(conn, "replace_goals", || {
        let keep: Vec<&str> = goals.iter().filter_map(submitted_id).collect();
        let mut stmt = conn
            .prepare("SELECT id FROM client_goals WHERE client_id = ?1 AND deleted_at IS NULL")
            .map_err(|e| e.to_string())?;
        let existing: Vec<String> = stmt
            .query_map([client_id], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        drop(stmt);
        // Soft delete, like every other entity, and for the same reason as
        // tags: a row that is simply gone is the one change "deleting
        // wins" cannot express, so a hard-deleted goal reappears from the other
        // device — and goals feed invoices. Marked first, so a goal removed in
        // the same save cannot collide with a new one put in its place.
        for id in existing.iter().filter(|id| !keep.contains(&id.as_str())) {
            conn.execute(
                "UPDATE client_goals SET deleted_at=?2, updated_at=?2 WHERE id=?1",
                rusqlite::params![id, now],
            )
            .map_err(|e| e.to_string())?;
        }
        for g in goals {
            match submitted_id(g) {
                Some(id) if existing.iter().any(|e| e == id) => {
                    conn.execute(
                        "UPDATE client_goals SET label=?2, minutes=?3, updated_at=?4 WHERE id=?1",
                        rusqlite::params![id, g.label, g.minutes, now],
                    )
                    .map_err(|e| e.to_string())?;
                }
                // An id we have never seen is treated as new rather than
                // refused: a goal that arrived by sync and was then edited
                // offline must not be lost to a failed lookup.
                //
                // `ON CONFLICT` because the insert can still collide: `existing`
                // holds only this client's live goals, so an id the database keeps
                // as a tombstone — or one belonging to another client — would
                // otherwise fail the whole client save with a raw "UNIQUE
                // constraint failed" in front of the user. The two conditions
                // on the conflict clause are the load-bearing part.
                // `deleted_at IS NULL` keeps the "deleting wins" conflict rule
                // true by refusing to revive a removed goal, and `client_id`
                // keeps one client's save from overwriting another client's
                // goal. Either way the collision leaves the stored row alone
                // instead of refusing the save.
                _ => {
                    let id = submitted_id(g).map(str::to_string).unwrap_or_else(new_id);
                    conn.execute(
                        "INSERT INTO client_goals (id, client_id, label, minutes, created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?5, NULL)
                         ON CONFLICT(id) DO UPDATE SET
                           label      = excluded.label,
                           minutes    = excluded.minutes,
                           updated_at = excluded.updated_at
                         WHERE client_goals.deleted_at IS NULL
                           AND client_goals.client_id = excluded.client_id",
                        rusqlite::params![id, client_id, g.label, g.minutes, now],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }
        Ok(())
    })
}

fn map_project(row: &Row) -> rusqlite::Result<Project> {
    Ok(Project {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        client_id: row.get("client_id")?,
        name: row.get("name")?,
        color: row.get("color")?,
        hourly_rate_cents: row.get("hourly_rate_cents")?,
        archived: row.get::<_, i64>("archived")? != 0,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

fn map_task(row: &Row) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        title: row.get("title")?,
        estimate_minutes: row.get("estimate_minutes")?,
        billable: row.get::<_, i64>("billable")? != 0,
        done: row.get::<_, i64>("done")? != 0,
        notes: row.get("notes")?,
        // map_task cannot see task_tags (a separate table): callers populate this
        // afterwards, either per-row (get_task) or in bulk (list_tasks).
        tag_ids: Vec::new(),
        sort_order: row.get("sort_order")?,
        hourly_rate_cents: row.get("hourly_rate_cents")?,
        parent_id: row.get("parent_id")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

fn map_time_entry(row: &Row) -> rusqlite::Result<TimeEntry> {
    Ok(TimeEntry {
        id: row.get("id")?,
        task_id: row.get("task_id")?,
        note: row.get("note")?,
        start_time: row.get("start_time")?,
        end_time: row.get("end_time")?,
        duration_ms: row.get("duration_ms")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
        owner_device_id: row.get("owner_device_id")?,
        heartbeat_at: row.get("heartbeat_at")?,
    })
}

fn map_task_link(row: &Row) -> rusqlite::Result<TaskLink> {
    Ok(TaskLink {
        task_id: row.get("task_id")?,
        source: row.get("source")?,
        external_id: row.get("external_id")?,
        identifier: row.get("identifier")?,
        url: row.get("url")?,
        linked_at: row.get("linked_at")?,
    })
}

fn map_tag(row: &Row) -> rusqlite::Result<Tag> {
    Ok(Tag {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        name: row.get("name")?,
        color: row.get("color")?,
        archived: row.get::<_, i64>("archived")? != 0,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

fn map_saved_view(row: &Row) -> rusqlite::Result<SavedView> {
    Ok(SavedView {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        name: row.get("name")?,
        query_json: row.get("query_json")?,
        group_by: row.get("group_by")?,
        mode: row.get("mode")?,
        sort_order: row.get("sort_order")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

// ---- workspaces ----

pub fn list_workspaces(conn: &Connection) -> Result<Vec<Workspace>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM workspaces WHERE deleted_at IS NULL AND archived = 0 ORDER BY sort_order, name")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], map_workspace)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn list_all_workspaces(conn: &Connection) -> Result<Vec<Workspace>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM workspaces WHERE deleted_at IS NULL ORDER BY sort_order, name")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], map_workspace)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

fn get_workspace(conn: &Connection, id: &str) -> Result<Workspace, String> {
    conn.query_row(
        "SELECT * FROM workspaces WHERE id = ?1",
        [id],
        map_workspace,
    )
    .map_err(|_| format!("workspace {id} not found"))
}

pub fn create_workspace(conn: &Connection, input: NewWorkspace) -> Result<Workspace, String> {
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO workspaces (id, name, color, icon, organization_id, hourly_rate_cents, currency, sort_order, archived, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?9, NULL)",
        rusqlite::params![id, input.name, input.color, input.icon, input.organization_id, input.hourly_rate_cents, input.currency, input.sort_order, now],
    )
    .map_err(|e| e.to_string())?;
    get_workspace(conn, &id)
}

/// Save the fields the caller actually edited. `baseline` is the workspace as
/// the caller loaded it; anything equal in both is left alone, so a value
/// another device changed in the meantime survives an edit to an unrelated
/// field. No `with_savepoint`: a single `UPDATE`, with no child table to keep
/// in step.
pub fn update_workspace(
    conn: &Connection,
    w: Workspace,
    baseline: Workspace,
) -> Result<Workspace, String> {
    let now = now_iso();
    let mut set = SetClause::new();
    set.set("name", w.name.clone(), baseline.name.clone());
    set.set("color", w.color.clone(), baseline.color.clone());
    set.set("icon", w.icon.clone(), baseline.icon.clone());
    set.set(
        "organization_id",
        w.organization_id.clone(),
        baseline.organization_id.clone(),
    );
    set.set(
        "hourly_rate_cents",
        w.hourly_rate_cents,
        baseline.hourly_rate_cents,
    );
    set.set("currency", w.currency.clone(), baseline.currency.clone());
    set.set("sort_order", w.sort_order, baseline.sort_order);
    set.set("archived", w.archived as i64, baseline.archived as i64);
    if !set.is_empty() {
        let changed = set.apply(conn, "workspaces", &w.id, &now)?;
        if changed == 0 {
            return Err(format!("workspace {} not found", w.id));
        }
    }
    get_workspace(conn, &w.id)
}

pub fn archive_workspace(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE workspaces SET archived=1, updated_at=?2 WHERE id=?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("workspace {id} not found"));
    }
    Ok(())
}

/// Soft-delete a workspace and cascade down to its clients, projects, tasks and entries.
pub fn delete_workspace(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    conn.execute(
        "UPDATE time_entries SET deleted_at=?2, updated_at=?2
         WHERE deleted_at IS NULL AND task_id IN (
           SELECT t.id FROM tasks t JOIN projects p ON t.project_id = p.id WHERE p.workspace_id = ?1
         )",
        rusqlite::params![id, now],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE tasks SET deleted_at=?2, updated_at=?2
         WHERE deleted_at IS NULL AND project_id IN (SELECT id FROM projects WHERE workspace_id = ?1)",
        rusqlite::params![id, now],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE projects SET deleted_at=?2, updated_at=?2 WHERE deleted_at IS NULL AND workspace_id = ?1",
        rusqlite::params![id, now],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE clients SET deleted_at=?2, updated_at=?2 WHERE deleted_at IS NULL AND workspace_id = ?1",
        rusqlite::params![id, now],
    )
    .map_err(|e| e.to_string())?;
    let changed = conn
        .execute(
            "UPDATE workspaces SET deleted_at=?2, updated_at=?2 WHERE deleted_at IS NULL AND id = ?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("workspace {id} not found"));
    }
    Ok(())
}

// ---- clients ----

pub fn list_clients(conn: &Connection) -> Result<Vec<Client>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM clients WHERE deleted_at IS NULL AND archived = 0 ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_client).map_err(|e| e.to_string())?;
    let mut clients = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    for client in clients.iter_mut() {
        client.goals = load_goals(conn, &client.id)?;
    }
    Ok(clients)
}

pub fn list_all_clients(conn: &Connection) -> Result<Vec<Client>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM clients WHERE deleted_at IS NULL ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_client).map_err(|e| e.to_string())?;
    let mut clients = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    for client in clients.iter_mut() {
        client.goals = load_goals(conn, &client.id)?;
    }
    Ok(clients)
}

fn get_client(conn: &Connection, id: &str) -> Result<Client, String> {
    let mut client = conn
        .query_row("SELECT * FROM clients WHERE id = ?1", [id], map_client)
        .map_err(|_| format!("client {id} not found"))?;
    client.goals = load_goals(conn, &client.id)?;
    Ok(client)
}

pub fn create_client(conn: &Connection, input: NewClient) -> Result<Client, String> {
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO clients (id, workspace_id, name, color, icon, hourly_rate_cents, currency, lexware_contact_id, tax_type, tax_rate_percentage, archived, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?11, NULL)",
        rusqlite::params![id, input.workspace_id, input.name, input.color, input.icon, input.hourly_rate_cents, input.currency, input.lexware_contact_id, input.tax_type, input.tax_rate_percentage, now],
    )
    .map_err(|e| e.to_string())?;
    replace_goals(conn, &id, &input.goals, &now)?;
    get_client(conn, &id)
}

/// Save the fields the caller actually edited. `baseline` is the client as the
/// caller loaded it; anything equal in both is left alone, so a name another
/// device changed in the meantime survives an edit to the colour.
///
/// `workspace_id` is deliberately not one of the columns this writes: doing so
/// would let a save move a client to a different workspace, a capability
/// nobody asked for.
pub fn update_client(conn: &Connection, c: Client, baseline: Client) -> Result<Client, String> {
    let now = now_iso();
    with_savepoint(conn, "update_client", || {
        let mut set = SetClause::new();
        set.set("name", c.name.clone(), baseline.name.clone());
        set.set("color", c.color.clone(), baseline.color.clone());
        set.set("icon", c.icon.clone(), baseline.icon.clone());
        set.set(
            "hourly_rate_cents",
            c.hourly_rate_cents,
            baseline.hourly_rate_cents,
        );
        set.set("currency", c.currency.clone(), baseline.currency.clone());
        set.set(
            "lexware_contact_id",
            c.lexware_contact_id.clone(),
            baseline.lexware_contact_id.clone(),
        );
        set.set("tax_type", c.tax_type.clone(), baseline.tax_type.clone());
        set.set(
            "tax_rate_percentage",
            c.tax_rate_percentage,
            baseline.tax_rate_percentage,
        );
        set.set("archived", c.archived as i64, baseline.archived as i64);

        // Skipped wholesale when the caller did not touch the list, so a name
        // edit does not rewrite every goal row and hand sync a change it then
        // has to merge. `ClientGoal`'s `PartialEq` ignores `client_id` (see
        // models.rs) — the wire format the frontend submits never carries one.
        let goals_changed = !same_goal_set(&c.goals, &baseline.goals);

        if !set.is_empty() {
            let changed = set.apply(conn, "clients", &c.id, &now)?;
            if changed == 0 {
                return Err(format!("client {} not found", c.id));
            }
        } else if goals_changed {
            // No scalar column changed, but the goal list did. `client_goals`
            // rows carry their own timestamps, but the client's own clock is
            // what the reporting layer reads, so a goals-only edit must still
            // bump it — mirrors the tags-changed branch of `update_task`.
            let changed = conn
                .execute(
                    "UPDATE clients SET updated_at=?1 WHERE id=?2",
                    rusqlite::params![now, c.id],
                )
                .map_err(|e| e.to_string())?;
            if changed == 0 {
                return Err(format!("client {} not found", c.id));
            }
        }
        // No existence check for a save that changes nothing, unlike
        // `update_task`'s `task_exists`: a row missing outright is reported by
        // the `get_client` this function ends with. A tombstoned client is not
        // refused, because `get_client` does not filter `deleted_at`; refusing
        // it here and for the other entities belongs in `SetClause::apply`.

        if goals_changed {
            let incoming: Vec<NewClientGoal> = c
                .goals
                .iter()
                .map(|g| NewClientGoal {
                    // An empty id is how the form says "brand new": `ClientGoal.id`
                    // is a String with a serde default, so a new row arrives as ""
                    // and not as an absent field. Passing "" through as an id would
                    // make two goals added in one save collide on `client_goals.id`.
                    id: Some(g.id.clone()).filter(|s| !s.is_empty()),
                    label: g.label.clone(),
                    minutes: g.minutes,
                })
                .collect();
            replace_goals(conn, &c.id, &incoming, &now)?;
        }
        Ok(())
    })?;
    get_client(conn, &c.id)
}

pub fn archive_client(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE clients SET archived=1, updated_at=?2 WHERE id=?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("client {id} not found"));
    }
    Ok(())
}

/// Permanently remove a client by soft-deleting it and all its projects, tasks and entries.
pub fn delete_client(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    conn.execute(
        "UPDATE time_entries SET deleted_at=?2, updated_at=?2
         WHERE deleted_at IS NULL AND task_id IN (
           SELECT t.id FROM tasks t JOIN projects p ON t.project_id = p.id WHERE p.client_id = ?1
         )",
        rusqlite::params![id, now],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE tasks SET deleted_at=?2, updated_at=?2
         WHERE deleted_at IS NULL AND project_id IN (SELECT id FROM projects WHERE client_id = ?1)",
        rusqlite::params![id, now],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE projects SET deleted_at=?2, updated_at=?2 WHERE deleted_at IS NULL AND client_id = ?1",
        rusqlite::params![id, now],
    )
    .map_err(|e| e.to_string())?;
    let changed = conn
        .execute(
            "UPDATE clients SET deleted_at=?2, updated_at=?2 WHERE deleted_at IS NULL AND id = ?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("client {id} not found"));
    }
    Ok(())
}

/// What `wipe_all_data` returns when sync's CRUD triggers are installed. The
/// frontend (`danger.vue`) matches on this prefix and shows
/// `settings.dropAllDataSignedIn` instead of the generic error.
pub const SYNC_ACTIVE_WIPE: &str =
    "SYNC_ACTIVE: sign out before deleting all data — while signed in, this would delete it on every device";

/// Danger Zone: permanently delete ALL rows from every table ("drop all data").
/// This is a hard delete (not a soft delete) and cannot be undone.
///
/// Refused, before anything is deleted, while sync's CRUD triggers are
/// installed (i.e. while signed in): a wipe would queue a DELETE for every
/// row, and once uploaded that deletes the same data on every other device
/// signed into the account, not just this one.
pub fn wipe_all_data(conn: &Connection) -> Result<(), String> {
    wipe(conn, true)
}

/// [`wipe_all_data`], except `sync_rejections`: for a first sign-in that
/// keeps the server's copy. The rows go, but the list of changes that were
/// not saved stays — it may hold the only copy of changes a sign-out kept
/// (sync's own code, `sync::controller`). Refused while triggers are
/// installed, just the same.
pub fn wipe_synced_data(conn: &Connection) -> Result<(), String> {
    wipe(conn, false)
}

fn wipe(conn: &Connection, with_rejections: bool) -> Result<(), String> {
    if crate::sync::triggers::installed(conn)? {
        return Err(SYNC_ACTIVE_WIPE.to_string());
    }
    // rebuild treats sync_rejections as data too (see rebuild_database); the
    // Danger-zone wipe must agree, or a rejection from before the wipe keeps
    // referring to rows that no longer exist
    let rejections = if with_rejections {
        "DELETE FROM sync_rejections;"
    } else {
        ""
    };
    conn.execute_batch(&format!(
        "BEGIN;
         -- before clients: invoice_exports references clients(id) without
         -- ON DELETE CASCADE, so deleting the clients first aborts on the
         -- foreign key
         DELETE FROM invoice_exports;
         DELETE FROM time_entries;
         DELETE FROM tasks;
         DELETE FROM projects;
         DELETE FROM client_goals;
         DELETE FROM clients;
         DELETE FROM saved_views;
         DELETE FROM tags;
         DELETE FROM workspaces;
         {rejections}
         COMMIT;"
    ))
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Dev tool: drop every table and recreate the canonical schema from `schema.sql`.
/// Unlike `wipe_all_data` (which only deletes rows), this also repairs a schema
/// that has drifted from `schema.sql`. Destroys ALL data.
///
/// Unlike `wipe_all_data`, this is never refused while signed in — it is the
/// schema-drift recovery tool, and a rebuilt file must still work afterwards.
/// Whether sync's CRUD triggers exist is recorded before the drop and restored
/// after `init`, or a rebuild would silently sign the device out.
pub fn rebuild_database(conn: &Connection) -> Result<(), String> {
    let had_triggers = crate::sync::triggers::installed(conn)?;
    // The batch below turns foreign_keys OFF as its first statement, and
    // `init` turns it back ON as its first (see below). If any DROP in
    // between fails, the batch stops right there and init never runs, leaving
    // foreign_keys OFF on the shared writer for the rest of the session —
    // every FK in every later write on it would go silently unenforced.
    if let Err(e) = conn.execute_batch(
        "PRAGMA foreign_keys = OFF;
         -- invoice_exports references clients(id): left standing it survives
         -- the rebuild with rows pointing at clients that no longer exist,
         -- and it is what stops a month being billed twice
         DROP TABLE IF EXISTS invoice_exports;
         DROP TABLE IF EXISTS task_links;
         DROP TABLE IF EXISTS task_tags;
         DROP TABLE IF EXISTS time_entries;
         DROP TABLE IF EXISTS tasks;
         DROP TABLE IF EXISTS projects;
         DROP TABLE IF EXISTS client_goals;
         DROP TABLE IF EXISTS clients;
         DROP TABLE IF EXISTS saved_views;
         DROP TABLE IF EXISTS tags;
         DROP TABLE IF EXISTS workspaces;
         -- the rejection log is data too: left standing, it would keep
         -- referring to rows a since-repaired schema may no longer match
         DROP TABLE IF EXISTS sync_rejections;
         -- without this the file still claims to be migrated, and init would
         -- recreate nothing, leaving an empty database that looks current
         DROP TABLE IF EXISTS schema_version;
         -- without this the recovery is worthless: the stale revision would
         -- survive the rebuild and fail the very next open
         DROP TABLE IF EXISTS baseline_revision;",
    ) {
        let _ = conn.execute_batch("PRAGMA foreign_keys = ON;");
        return Err(e.to_string());
    }
    init(conn)?; // recreates tables + indexes from SCHEMA and re-enables foreign_keys
    if had_triggers {
        crate::sync::triggers::install(conn)?;
    }
    Ok(())
}

// ---- projects ----

pub fn list_projects(conn: &Connection) -> Result<Vec<Project>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM projects WHERE deleted_at IS NULL AND archived = 0 ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_project).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn list_all_projects(conn: &Connection) -> Result<Vec<Project>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_project).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

fn get_project(conn: &Connection, id: &str) -> Result<Project, String> {
    conn.query_row("SELECT * FROM projects WHERE id = ?1", [id], map_project)
        .map_err(|_| format!("project {id} not found"))
}

pub fn create_project(conn: &Connection, input: NewProject) -> Result<Project, String> {
    if let Some(cid) = input.client_id.as_deref() {
        let client = get_client(conn, cid)?;
        if client.workspace_id != input.workspace_id {
            return Err(format!(
                "client {cid} is not in workspace {}",
                input.workspace_id
            ));
        }
    }
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO projects (id, workspace_id, client_id, name, color, hourly_rate_cents, archived, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7, NULL)",
        rusqlite::params![id, input.workspace_id, input.client_id, input.name, input.color, input.hourly_rate_cents, now],
    )
    .map_err(|e| e.to_string())?;
    get_project(conn, &id)
}

/// Save the fields the caller actually edited. `baseline` is the project as
/// the caller loaded it; anything equal in both is left alone, so a value
/// another device changed in the meantime survives an edit to an unrelated
/// field.
///
/// `workspace_id` is deliberately not one of the columns this writes: a
/// project cannot change workspace, and the consistency check just below
/// validates `p.workspace_id` against the client's on the assumption that it
/// is the value already stored — writing it would outflank that check.
pub fn update_project(conn: &Connection, p: Project, baseline: Project) -> Result<Project, String> {
    // Deliberately first: the consistency check runs before
    // anything is written, and `workspace_id` is not in the diff below, so the
    // value it validates is the one already stored.
    if let Some(cid) = p.client_id.as_deref() {
        let client = get_client(conn, cid)?;
        if client.workspace_id != p.workspace_id {
            return Err(format!(
                "client {cid} is not in workspace {}",
                p.workspace_id
            ));
        }
    }
    let now = now_iso();
    let mut set = SetClause::new();
    set.set("client_id", p.client_id.clone(), baseline.client_id.clone());
    set.set("name", p.name.clone(), baseline.name.clone());
    set.set("color", p.color.clone(), baseline.color.clone());
    set.set(
        "hourly_rate_cents",
        p.hourly_rate_cents,
        baseline.hourly_rate_cents,
    );
    set.set("archived", p.archived as i64, baseline.archived as i64);
    if !set.is_empty() {
        let changed = set.apply(conn, "projects", &p.id, &now)?;
        if changed == 0 {
            return Err(format!("project {} not found", p.id));
        }
    }
    get_project(conn, &p.id)
}

pub fn archive_project(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE projects SET archived=1, updated_at=?2 WHERE id=?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("project {id} not found"));
    }
    Ok(())
}

// ---- tasks ----

fn task_exists(conn: &Connection, id: &str) -> Result<bool, String> {
    conn.query_row(
        "SELECT 1 FROM tasks WHERE id = ?1 AND deleted_at IS NULL",
        [id],
        |_| Ok(true),
    )
    .or_else(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => Ok(false),
        other => Err(other.to_string()),
    })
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

/// Do these two id lists hold the same ids, in any order?
///
/// Order must not count as a change. `task_tags_for` reads `ORDER BY tag_id`, so
/// a baseline is sorted, but `TagPicker` hands back the order the user's clicks
/// produced — remove a tag and put it back and the same *set* arrives as
/// `[b, a]`. Comparing the `Vec`s directly would run `replace_task_tags` as a
/// no-op diff and bump `updated_at`: a sync upload for an edit nobody made.
fn same_id_set(a: &[String], b: &[String]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut a: Vec<&String> = a.iter().collect();
    let mut b: Vec<&String> = b.iter().collect();
    a.sort();
    b.sort();
    a == b
}

/// The same question for a goal list. Sorted by the identity `ClientGoal`'s
/// `PartialEq` uses — `id`, then `minutes`, then `label`, never `client_id` (see
/// models.rs) — so the comparison stays order-insensitive without `Ord` on
/// `ClientGoal` itself. Sorting by `id` first also settles the case `load_goals`
/// cannot: its `ORDER BY minutes ASC` leaves two goals at the same threshold in
/// whatever order SQLite chose.
fn same_goal_set(a: &[ClientGoal], b: &[ClientGoal]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let key = |g: &ClientGoal| (g.id.clone(), g.minutes, g.label.clone());
    let mut a: Vec<_> = a.iter().map(key).collect();
    let mut b: Vec<_> = b.iter().map(key).collect();
    a.sort();
    b.sort();
    a == b
}

/// Collects the columns whose value actually changed, so a save writes only
/// those.
///
/// A whole-row `UPDATE` is fine on one machine and wrong the moment two sync:
/// the object a form submits was loaded minutes ago, so writing all of it
/// overwrites whatever another device changed in the meantime with a stale
/// copy. Comparing against the *stored* row cannot help — it would see the
/// difference and write it. Only the caller knows which fields it edited, and
/// the baseline is how it says so.
struct SetClause {
    columns: Vec<String>,
    values: Vec<Box<dyn rusqlite::ToSql>>,
}

impl SetClause {
    fn new() -> Self {
        Self {
            columns: Vec::new(),
            values: Vec::new(),
        }
    }

    /// Record `column` only if `next` differs from what the caller loaded.
    fn set<T>(&mut self, column: &str, next: T, baseline: T)
    where
        T: rusqlite::ToSql + PartialEq + 'static,
    {
        if next != baseline {
            self.columns.push(column.to_string());
            self.values.push(Box::new(next));
        }
    }

    fn is_empty(&self) -> bool {
        self.columns.is_empty()
    }

    /// Write the collected columns, plus `updated_at`. Returns the number of
    /// rows changed. Callers must check `is_empty` first: an empty clause must
    /// write nothing at all, not even the timestamp, or opening and closing a
    /// form would produce a sync upload every time.
    fn apply(self, conn: &Connection, table: &str, id: &str, now: &str) -> Result<usize, String> {
        // Documented as the caller's job, and enforced here anyway: with no
        // columns, `assignments.join(", ")` is "" and the SQL comes out as
        // `UPDATE tasks SET , updated_at=?1 …`, a syntax error rather than the
        // no-op the contract promises.
        if self.columns.is_empty() {
            return Ok(0);
        }
        // `table` and the column names are compile-time literals from this
        // file, never user input; every value is bound.
        let assignments: Vec<String> = self
            .columns
            .iter()
            .enumerate()
            .map(|(i, col)| format!("{col}=?{}", i + 1))
            .collect();
        let n = self.columns.len();
        let sql = format!(
            "UPDATE {table} SET {}, updated_at=?{} WHERE id=?{}",
            assignments.join(", "),
            n + 1,
            n + 2
        );
        let mut params: Vec<&dyn rusqlite::ToSql> = self.values.iter().map(|v| &**v).collect();
        params.push(&now);
        params.push(&id);
        conn.execute(&sql, params.as_slice())
            .map_err(|e| e.to_string())
    }
}

/// Apply the submitted tag list as a difference, not a rewrite. Deleting every
/// row and reinserting is invisible on one device, but once two devices sync it
/// turns a drag-reorder into a delete-and-recreate of every tag on every
/// sibling task — resurrecting tags another device removed.
fn replace_task_tags(conn: &Connection, task_id: &str, tag_ids: &[String]) -> Result<(), String> {
    with_savepoint(conn, "replace_task_tags", || {
        let mut stmt = conn
            .prepare("SELECT tag_id FROM task_tags WHERE task_id = ?1")
            .map_err(|e| e.to_string())?;
        let existing: Vec<String> = stmt
            .query_map([task_id], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        drop(stmt);

        for gone in existing.iter().filter(|t| !tag_ids.contains(t)) {
            conn.execute(
                "DELETE FROM task_tags WHERE task_id = ?1 AND tag_id = ?2",
                rusqlite::params![task_id, gone],
            )
            .map_err(|e| e.to_string())?;
        }
        let mut inserted: Vec<&str> = Vec::new();
        for added in tag_ids.iter().filter(|t| !existing.contains(t)) {
            // A repeated id in one payload (an import, a hand-built call —
            // `TagPicker` cannot produce one) would insert the same derived pair
            // id twice and refuse the whole task save on the primary key.
            if inserted.contains(&added.as_str()) {
                continue;
            }
            inserted.push(added);
            // Not a tag the database holds as deleted: the tag row survives its
            // own soft delete, so the foreign key alone would let a task point
            // at a tag every list has stopped showing. Such a row would sync,
            // and would come back if the tag were ever restored.
            //
            // Phrased as "no tombstone with this id" rather than "a live tag with
            // this id" on purpose: an id with no tag row at all still reaches the
            // INSERT and is still refused by the foreign key, so a bogus id remains
            // an error instead of becoming silence.
            conn.execute(
                "INSERT INTO task_tags (id, task_id, tag_id)
                 SELECT ?1, ?2, ?3
                 WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id = ?3 AND deleted_at IS NOT NULL)",
                rusqlite::params![pair_id(task_id, added), task_id, added],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    })
}

fn task_tags_for(conn: &Connection, task_id: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("SELECT tag_id FROM task_tags WHERE task_id = ?1 ORDER BY tag_id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([task_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

/// task_id -> tag ids, for the whole table. One query beats N per task.
fn task_tag_index(conn: &Connection) -> Result<HashMap<String, Vec<String>>, String> {
    let mut stmt = conn
        .prepare("SELECT task_id, tag_id FROM task_tags")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;
    let mut index: HashMap<String, Vec<String>> = HashMap::new();
    for row in rows {
        let (task_id, tag_id) = row.map_err(|e| e.to_string())?;
        index.entry(task_id).or_default().push(tag_id);
    }
    Ok(index)
}

pub fn list_tasks(conn: &Connection, filter: TaskFilter) -> Result<Vec<Task>, String> {
    let mut sql = String::from("SELECT * FROM tasks WHERE deleted_at IS NULL");
    if filter.project_id.is_some() {
        sql.push_str(" AND project_id = ?1");
    }
    if !filter.include_done {
        sql.push_str(" AND done = 0");
    }
    // `sort_order` alone is not a total order: two devices creating a task offline
    // in the same project both compute MIN(sort_order) - 1 and land on the same
    // number. created_at then id makes the result the same on every device and on
    // every refresh. Interleaved offline reorders are accepted, not solved.
    sql.push_str(" ORDER BY sort_order, created_at, id");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let map = |rows: rusqlite::MappedRows<_>| {
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())
    };
    let mut tasks: Vec<Task> = match filter.project_id {
        Some(pid) => map(stmt.query_map([pid], map_task).map_err(|e| e.to_string())?)?,
        None => map(stmt.query_map([], map_task).map_err(|e| e.to_string())?)?,
    };
    let mut tags_by_task = task_tag_index(conn)?;
    for task in tasks.iter_mut() {
        task.tag_ids = tags_by_task.remove(&task.id).unwrap_or_default();
    }
    Ok(tasks)
}

fn get_task(conn: &Connection, id: &str) -> Result<Task, String> {
    let mut task = conn
        .query_row("SELECT * FROM tasks WHERE id = ?1", [id], map_task)
        .map_err(|_| format!("task {id} not found"))?;
    task.tag_ids = task_tags_for(conn, &task.id)?;
    Ok(task)
}

pub fn create_task(conn: &Connection, input: NewTask) -> Result<Task, String> {
    let project_present: bool = conn
        .query_row(
            "SELECT 1 FROM projects WHERE id = ?1 AND deleted_at IS NULL",
            [&input.project_id],
            |_| Ok(true),
        )
        .unwrap_or(false);
    if !project_present {
        return Err(format!("project {} not found", input.project_id));
    }
    // new tasks land on top: a sort_order below every sibling
    let sort_order: i64 = conn
        .query_row(
            "SELECT COALESCE(MIN(sort_order), 1) - 1 FROM tasks WHERE project_id = ?1",
            [&input.project_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    // snapshot the owning project's/client's current effective hourly rate so
    // later rate changes don't retroactively alter this task's earnings.
    // Project rate takes precedence over client rate (same precedence used
    // for billing resolution in `report`).
    // Intentionally NOT frozen: the workspace tier is the coarsest default and is
    // resolved live in report() when neither project nor client has a rate.
    let rate_cents: Option<i64> = conn
        .query_row(
            "SELECT COALESCE(p.hourly_rate_cents, c.hourly_rate_cents) FROM projects p
             LEFT JOIN clients c ON p.client_id = c.id WHERE p.id = ?1",
            [&input.project_id],
            |r| r.get(0),
        )
        .unwrap_or(None);
    let id = new_id();
    let now = now_iso();
    with_savepoint(conn, "create_task", || {
        conn.execute(
            "INSERT INTO tasks (id, project_id, title, estimate_minutes, billable, done, notes, sort_order, hourly_rate_cents, created_at, updated_at, deleted_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, ?9, ?9, NULL)",
            rusqlite::params![id, input.project_id, input.title, input.estimate_minutes, input.billable as i64, input.notes, sort_order, rate_cents, now],
        )
        .map_err(|e| e.to_string())?;
        replace_task_tags(conn, &id, &input.tag_ids)
    })?;
    get_task(conn, &id)
}

/// Save the fields the caller actually edited. `baseline` is the task as the
/// caller loaded it; anything equal in both is left alone, so a value another
/// device changed in the meantime survives.
///
/// The tag replacement runs in the same SAVEPOINT as the row UPDATE — a wholesale
/// tag swap that fails partway (e.g. a stale tag id) must not leave the task
/// re-tagged with only some of the requested tags.
pub fn update_task(conn: &Connection, t: Task, baseline: Task) -> Result<Task, String> {
    let now = now_iso();
    with_savepoint(conn, "update_task", || {
        let mut set = SetClause::new();
        set.set(
            "project_id",
            t.project_id.clone(),
            baseline.project_id.clone(),
        );
        set.set("parent_id", t.parent_id.clone(), baseline.parent_id.clone());
        set.set("title", t.title.clone(), baseline.title.clone());
        set.set(
            "estimate_minutes",
            t.estimate_minutes,
            baseline.estimate_minutes,
        );
        set.set("billable", t.billable as i64, baseline.billable as i64);
        set.set("done", t.done as i64, baseline.done as i64);
        set.set("notes", t.notes.clone(), baseline.notes.clone());
        set.set("sort_order", t.sort_order, baseline.sort_order);
        set.set(
            "hourly_rate_cents",
            t.hourly_rate_cents,
            baseline.hourly_rate_cents,
        );

        // The tag list is its own table, and `replace_task_tags` already applies
        // it as a difference rather than a rewrite. Skip `replace_task_tags`
        // entirely when the caller did not touch it, so an unchanged save writes
        // nothing there either.
        let tags_changed = !same_id_set(&t.tag_ids, &baseline.tag_ids);

        if !set.is_empty() {
            let changed = set.apply(conn, "tasks", &t.id, &now)?;
            if changed == 0 {
                return Err(format!("task {} not found", t.id));
            }
        } else if tags_changed {
            // No scalar column changed, but the tag list did. `task_tags` carries
            // no timestamp of its own, so without this the task's `updated_at`
            // would stay put and a tag-only edit would leave no timestamp
            // evidence anywhere — undetectable by sync, reporting, or the
            // calendar, all of which read `tasks.updated_at`.
            let changed = conn
                .execute(
                    "UPDATE tasks SET updated_at=?1 WHERE id=?2",
                    rusqlite::params![now, t.id],
                )
                .map_err(|e| e.to_string())?;
            if changed == 0 {
                return Err(format!("task {} not found", t.id));
            }
        } else if !task_exists(conn, &t.id)? {
            // Nothing to write, but a caller saving a task that has since been
            // deleted still deserves the error it would have got.
            return Err(format!("task {} not found", t.id));
        }

        if tags_changed {
            replace_task_tags(conn, &t.id, &t.tag_ids)?;
        }
        Ok(())
    })?;
    get_task(conn, &t.id)
}

/// Persist many task layout writes in ONE transaction. A drag reorder or an
/// ungroup rewrites every sibling row; per-row autocommit UPDATEs each fsync
/// separately, which makes those drags crawl. Each pair is
/// `(edited, as_loaded)`. Callers do not open their own transaction; do not nest.
pub fn update_tasks(conn: &Connection, batch: Vec<(Task, Task)>) -> Result<Vec<Task>, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(batch.len());
    for (next, baseline) in batch {
        out.push(update_task(&tx, next, baseline)?);
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn set_task_done(conn: &Connection, id: &str, done: bool) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE tasks SET done=?2, updated_at=?3 WHERE id=?1",
            rusqlite::params![id, done as i64, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("task {id} not found"));
    }
    Ok(())
}

// ---- task links ----

/// Create a task and its issue link in ONE transaction: a failed link must not
/// leave an orphan task behind. The unique index on (source, external_id) is what
/// rejects a second task for the same issue.
pub fn create_task_from_issue(
    conn: &Connection,
    input: NewTask,
    link: NewTaskLink,
) -> Result<Task, String> {
    // `unchecked_transaction` is the same `BEGIN DEFERRED` as `transaction`; it
    // only drops the `&mut` borrow, which a leased pool connection cannot give.
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let task = create_task(&tx, input)?;
    tx.execute(
        "INSERT INTO task_links (id, task_id, source, external_id, identifier, url, linked_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        rusqlite::params![
            pair_id(&task.id, &link.source),
            &task.id,
            &link.source,
            &link.external_id,
            &link.identifier,
            &link.url,
            &now_iso(),
        ],
    )
    .map_err(|e| {
        if e.to_string().contains("UNIQUE") {
            format!("issue {} is already linked to a task", link.identifier)
        } else {
            e.to_string()
        }
    })?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(task)
}

/// Link a task that already exists — the same row `create_task_from_issue`
/// writes, made after the fact. No transaction is needed: it is one statement,
/// and the two unique constraints do the rejecting. The unique index on
/// (task_id, source) refuses a second issue for the task; the unique index on
/// (source, external_id) refuses a second task for the issue.
pub fn link_task(conn: &Connection, task_id: &str, link: NewTaskLink) -> Result<TaskLink, String> {
    let linked_at = now_iso();
    conn.execute(
        "INSERT INTO task_links (id, task_id, source, external_id, identifier, url, linked_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        rusqlite::params![
            pair_id(task_id, &link.source),
            task_id,
            &link.source,
            &link.external_id,
            &link.identifier,
            &link.url,
            &linked_at,
        ],
    )
    .map_err(|e| {
        let message = e.to_string();
        if message.contains("UNIQUE") || message.contains("PRIMARY KEY") {
            format!("issue {} is already linked to a task", link.identifier)
        } else if message.contains("FOREIGN KEY") {
            format!("task {task_id} not found")
        } else {
            message
        }
    })?;
    Ok(TaskLink {
        task_id: task_id.to_string(),
        source: link.source,
        external_id: link.external_id,
        identifier: link.identifier,
        url: link.url,
        linked_at,
    })
}

pub fn get_task_link(conn: &Connection, task_id: &str) -> Result<Option<TaskLink>, String> {
    conn.query_row(
        "SELECT * FROM task_links WHERE task_id = ?1",
        [task_id],
        map_task_link,
    )
    .optional()
    .map_err(|e| e.to_string())
}

pub fn get_task_link_by_external(
    conn: &Connection,
    source: &str,
    external_id: &str,
) -> Result<Option<TaskLink>, String> {
    conn.query_row(
        "SELECT * FROM task_links WHERE source = ?1 AND external_id = ?2",
        [source, external_id],
        map_task_link,
    )
    .optional()
    .map_err(|e| e.to_string())
}

pub fn list_task_links(conn: &Connection) -> Result<Vec<TaskLink>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM task_links")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], map_task_link)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

// ---- time entries ----

fn get_entry(conn: &Connection, id: &str) -> Result<TimeEntry, String> {
    conn.query_row(
        "SELECT * FROM time_entries WHERE id = ?1",
        [id],
        map_time_entry,
    )
    .map_err(|_| format!("entry {id} not found"))
}

/// Create a manual, already-finished entry. Unlike start_timer this does NOT
/// stop a running timer — it just inserts a closed entry (for manual time edits).
pub fn create_entry(conn: &Connection, input: NewEntry) -> Result<TimeEntry, String> {
    if !task_exists(conn, &input.task_id)? {
        return Err(format!("task {} not found", input.task_id));
    }
    let id = new_id();
    let now = now_iso();
    let duration_ms = (parse_ms(&input.end_time)? - parse_ms(&input.start_time)?).max(0);
    conn.execute(
        "INSERT INTO time_entries (id, task_id, note, start_time, end_time, duration_ms, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, NULL)",
        rusqlite::params![id, input.task_id, input.note, input.start_time, input.end_time, duration_ms, now],
    )
    .map_err(|e| e.to_string())?;
    get_entry(conn, &id)
}

pub fn start_timer(
    conn: &Connection,
    task_id: &str,
    note: &str,
    device_id: &str,
) -> Result<TimeEntry, String> {
    if !task_exists(conn, task_id)? {
        return Err(format!("task {task_id} not found"));
    }
    let now = now_iso();
    let id = new_id();
    conn.execute(
        "INSERT INTO time_entries
         (id, task_id, note, start_time, end_time, duration_ms, created_at, updated_at, deleted_at, owner_device_id, heartbeat_at)
         VALUES (?1, ?2, ?3, ?4, NULL, 0, ?4, ?4, NULL, ?5, ?4)",
        rusqlite::params![id, task_id, note, now, device_id],
    )
    .map_err(|e| e.to_string())?;
    get_entry(conn, &id)
}

/// Close a running entry at `duration_ms`.
///
/// `_device_id` is unread on purpose: any device may stop any timer, and this is
/// the one deliberate cross-device write in the design — a user pressing Stop
/// means it. It is in the signature so the boundary carries the caller's identity
/// the way every other timer call does, and so adding an ownership rule later is
/// a change to this function and not to five call sites.
pub fn stop_timer(
    conn: &Connection,
    id: &str,
    duration_ms: i64,
    _device_id: &str,
) -> Result<TimeEntry, String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE time_entries SET end_time=?2, duration_ms=?3, updated_at=?2, \
             owner_device_id = NULL, heartbeat_at = NULL WHERE id=?1",
            rusqlite::params![id, now, duration_ms],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("entry {id} not found"));
    }
    get_entry(conn, id)
}

/// Bank a running entry's credited duration.
///
/// Only the owning device may do this for a *running* entry: every device shows
/// the entry counting up, but two devices writing this column from their own
/// clocks credit more time than elapsed once parallel tracking divides it. A
/// finished entry has no owner and may be corrected by anyone — editing history
/// is not banking.
///
/// A NULL owner on a running entry is refused too, not just a conflicting one.
/// This command is reachable from any renderer code, and a permitted write here
/// also refreshes `heartbeat_at` — which would make an unclaimed (or genuinely
/// abandoned) entry look alive and block the very claim (`claim_running_entry`)
/// that exists to rescue it. Claim it first.
pub fn set_entry_duration(
    conn: &Connection,
    id: &str,
    duration_ms: i64,
    device_id: &str,
) -> Result<TimeEntry, String> {
    let existing = get_entry(conn, id)?;
    let is_running = existing.end_time.is_none();
    if is_running {
        match existing.owner_device_id.as_deref() {
            Some(owner) if owner == device_id => {}
            Some(owner) => {
                return Err(format!(
                    "entry {id} is running on another device (owner {owner}); \
                     only its owner banks its duration"
                ));
            }
            None => {
                return Err(format!(
                    "entry {id} is running and unclaimed; claim it before banking its duration"
                ));
            }
        }
    }
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE time_entries SET duration_ms=?2, updated_at=?3, \
             heartbeat_at = CASE WHEN end_time IS NULL THEN ?3 ELSE heartbeat_at END \
             WHERE id=?1",
            rusqlite::params![id, duration_ms, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("entry {id} not found"));
    }
    get_entry(conn, id)
}

/// How long an owner may be silent before another device may take its running
/// entries over. The heartbeat is 15s, so this is eight missed beats — long
/// enough that a busy machine or a slow sync is not mistaken for a closed lid.
const OWNER_SILENCE_MS: i64 = 120_000;

/// Take over banking an entry whose owner has gone quiet — a closed laptop lid,
/// a killed process. Refuses while the owner is still beating, so two devices
/// cannot trade ownership back and forth every beat.
pub fn claim_running_entry(
    conn: &Connection,
    id: &str,
    device_id: &str,
) -> Result<TimeEntry, String> {
    let existing = get_entry(conn, id)?;
    if existing.end_time.is_some() {
        return Err(format!("entry {id} is not running"));
    }
    if existing.owner_device_id.as_deref() == Some(device_id) {
        return Ok(existing);
    }
    let silent_for = match existing.heartbeat_at.as_deref() {
        // No heartbeat at all: nothing has ever banked it, so it is free.
        None => OWNER_SILENCE_MS + 1,
        Some(beat) => parse_ms(&now_iso())? - parse_ms(beat)?,
    };
    if silent_for < OWNER_SILENCE_MS {
        return Err(format!(
            "entry {id} is still being tracked on another device"
        ));
    }
    let now = now_iso();
    conn.execute(
        "UPDATE time_entries SET owner_device_id=?2, heartbeat_at=?3, updated_at=?3 WHERE id=?1",
        rusqlite::params![id, device_id, now],
    )
    .map_err(|e| e.to_string())?;
    get_entry(conn, id)
}

pub fn get_running_entries(conn: &Connection) -> Result<Vec<TimeEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT * FROM time_entries WHERE end_time IS NULL AND deleted_at IS NULL ORDER BY start_time",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], map_time_entry)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn list_entries(conn: &Connection, filter: DateRange) -> Result<Vec<TimeEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT * FROM time_entries
             WHERE deleted_at IS NULL AND start_time >= ?1 AND start_time < ?2
             ORDER BY start_time",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![filter.from, filter.to], map_time_entry)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn list_entries_by_task(conn: &Connection, task_id: &str) -> Result<Vec<TimeEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT * FROM time_entries
             WHERE deleted_at IS NULL AND task_id = ?1
             ORDER BY start_time DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([task_id], map_time_entry)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

/// Save the fields the dialog actually edited. `baseline` is the patch as the
/// dialog was opened with; anything equal in both is left alone, so a note or a
/// task reassignment another device made survives an edit to the times.
pub fn update_entry(
    conn: &Connection,
    id: &str,
    patch: EntryPatch,
    baseline: EntryPatch,
) -> Result<TimeEntry, String> {
    let existing = get_entry(conn, id)?;
    if let Some(ref tid) = patch.task_id {
        if !task_exists(conn, tid)? {
            return Err(format!("task {tid} not found"));
        }
    }
    let now = now_iso();
    // `duration_ms` is derived from the two timestamps rather than submitted, so
    // it is compared against what the baseline's timestamps imply — otherwise an
    // untouched entry would still rewrite the column with the same number, and a
    // save that changed nothing would produce a sync upload.
    let duration_of = |p: &EntryPatch| -> Result<i64, String> {
        Ok(match p.end_time {
            Some(ref end) => (parse_ms(end)? - parse_ms(&p.start_time)?).max(0),
            None => 0,
        })
    };
    let task_id = patch
        .task_id
        .clone()
        .unwrap_or_else(|| existing.task_id.clone());
    let baseline_task_id = baseline
        .task_id
        .clone()
        .unwrap_or_else(|| existing.task_id.clone());

    let mut set = SetClause::new();
    set.set("task_id", task_id, baseline_task_id);
    set.set("note", patch.note.clone(), baseline.note.clone());
    set.set(
        "start_time",
        patch.start_time.clone(),
        baseline.start_time.clone(),
    );
    set.set(
        "end_time",
        patch.end_time.clone(),
        baseline.end_time.clone(),
    );
    set.set("duration_ms", duration_of(&patch)?, duration_of(&baseline)?);

    if !set.is_empty() {
        let changed = set.apply(conn, "time_entries", id, &now)?;
        if changed == 0 {
            return Err(format!("entry {id} not found"));
        }
    }
    get_entry(conn, id)
}

pub fn delete_entry(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE time_entries SET deleted_at=?2, updated_at=?2 WHERE id=?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("entry {id} not found"));
    }
    Ok(())
}

// ---- search ----

/// Parse an ISO-8601 timestamp to epoch milliseconds.
fn parse_ms(iso: &str) -> Result<i64, String> {
    chrono::DateTime::parse_from_rfc3339(iso)
        .map(|dt| dt.timestamp_millis())
        .map_err(|e| e.to_string())
}

pub fn search(conn: &Connection, query: &str) -> Result<Vec<SearchResult>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let like = format!("%{}%", q.to_lowercase());
    let mut out: Vec<SearchResult> = Vec::new();

    let mut cs = conn
        .prepare("SELECT id, name FROM clients WHERE deleted_at IS NULL AND LOWER(name) LIKE ?1")
        .map_err(|e| e.to_string())?;
    for r in cs
        .query_map([&like], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?
    {
        let (id, name) = r.map_err(|e| e.to_string())?;
        out.push(SearchResult {
            kind: "client".into(),
            id,
            label: name,
            context: "Client".into(),
        });
    }

    let mut ps = conn
        .prepare("SELECT id, name FROM projects WHERE deleted_at IS NULL AND LOWER(name) LIKE ?1")
        .map_err(|e| e.to_string())?;
    for r in ps
        .query_map([&like], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?
    {
        let (id, name) = r.map_err(|e| e.to_string())?;
        out.push(SearchResult {
            kind: "project".into(),
            id,
            label: name,
            context: "Project".into(),
        });
    }

    let mut ts = conn
        .prepare(
            "SELECT t.id, t.title, p.name FROM tasks t
             LEFT JOIN projects p ON p.id = t.project_id
             WHERE t.deleted_at IS NULL AND (LOWER(t.title) LIKE ?1 OR LOWER(t.notes) LIKE ?1)",
        )
        .map_err(|e| e.to_string())?;
    for r in ts
        .query_map([&like], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?
    {
        let (id, title, pname) = r.map_err(|e| e.to_string())?;
        out.push(SearchResult {
            kind: "task".into(),
            id,
            label: title,
            context: pname.unwrap_or_else(|| "Task".into()),
        });
    }

    Ok(out)
}

// ---- tags ----

fn get_tag(conn: &Connection, id: &str) -> Result<Tag, String> {
    // `deleted_at IS NULL` because deleting a tag is a soft delete: without it,
    // `update_tag` would happily write to a tag every list has stopped showing.
    conn.query_row(
        "SELECT * FROM tags WHERE id = ?1 AND deleted_at IS NULL",
        [id],
        map_tag,
    )
    .map_err(|_| format!("tag {id} not found"))
}

pub fn list_tags(conn: &Connection) -> Result<Vec<Tag>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM tags WHERE deleted_at IS NULL AND archived = 0 ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_tag).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn list_all_tags(conn: &Connection) -> Result<Vec<Tag>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM tags WHERE deleted_at IS NULL ORDER BY archived, name")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_tag).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn create_tag(conn: &Connection, input: NewTag) -> Result<Tag, String> {
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO tags (id, workspace_id, name, color, archived, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5, NULL)",
        rusqlite::params![id, input.workspace_id, input.name, input.color, now],
    )
    .map_err(|e| e.to_string())?;
    get_tag(conn, &id)
}

/// A tag that has been soft-deleted is not there to be renamed, in either
/// direction: without this check, `SetClause::apply`'s plain `WHERE id=?`
/// would happily write to a tombstoned row (it has no `deleted_at IS NULL`
/// clause of its own), bumping `updated_at` before the caller is ever told the
/// tag does not exist — a change "the later arrival wins" would carry. Checked
/// up front, like `task_exists` in `update_task`, rather than folded into the
/// `UPDATE`'s `WHERE`, because `SetClause::apply` builds one `WHERE id=?` for
/// every table it writes and has no room for a second, table-specific clause.
fn tag_exists(conn: &Connection, id: &str) -> Result<bool, String> {
    conn.query_row(
        "SELECT 1 FROM tags WHERE id = ?1 AND deleted_at IS NULL",
        [id],
        |_| Ok(true),
    )
    .or_else(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => Ok(false),
        other => Err(other.to_string()),
    })
}

/// Save the fields the caller actually edited. `baseline` is the tag as the
/// caller loaded it; anything equal in both is left alone, so a value another
/// device changed in the meantime survives an edit to an unrelated field.
pub fn update_tag(conn: &Connection, t: Tag, baseline: Tag) -> Result<Tag, String> {
    if !tag_exists(conn, &t.id)? {
        return Err(format!("tag {} not found", t.id));
    }
    let now = now_iso();
    let mut set = SetClause::new();
    set.set("name", t.name.clone(), baseline.name.clone());
    set.set("color", t.color.clone(), baseline.color.clone());
    set.set("archived", t.archived as i64, baseline.archived as i64);
    if !set.is_empty() {
        let changed = set.apply(conn, "tags", &t.id, &now)?;
        if changed == 0 {
            return Err(format!("tag {} not found", t.id));
        }
    }
    get_tag(conn, &t.id)
}

/// Same filter, and for the same reason, as `update_tag` — without it archiving a
/// deleted tag would return `Ok(())` and modify it silently.
pub fn archive_tag(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE tags SET archived=1, updated_at=?2 WHERE id=?1 AND deleted_at IS NULL",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("tag {id} not found"));
    }
    Ok(())
}

/// Soft delete, like every other entity. The `task_tags` rows must be removed
/// explicitly: the foreign key's `ON DELETE CASCADE` never fires, because the
/// tag row stays. Both statements go in one savepoint so a task
/// can never be left pointing at a tag the lists no longer show.
pub fn delete_tag(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    with_savepoint(conn, "delete_tag", || {
        let changed = conn
            .execute(
                "UPDATE tags SET deleted_at=?2, updated_at=?2 WHERE id=?1 AND deleted_at IS NULL",
                rusqlite::params![id, now],
            )
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err(format!("tag {id} not found"));
        }
        conn.execute("DELETE FROM task_tags WHERE tag_id = ?1", [id])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

// ---- saved views ----

fn get_saved_view(conn: &Connection, id: &str) -> Result<SavedView, String> {
    conn.query_row(
        "SELECT * FROM saved_views WHERE id = ?1",
        [id],
        map_saved_view,
    )
    .map_err(|_| format!("saved view {id} not found"))
}

pub fn list_saved_views(conn: &Connection) -> Result<Vec<SavedView>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT * FROM saved_views WHERE deleted_at IS NULL ORDER BY sort_order, created_at",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], map_saved_view)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn create_saved_view(conn: &Connection, input: NewSavedView) -> Result<SavedView, String> {
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO saved_views (id, workspace_id, name, query_json, group_by, mode, sort_order, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7, NULL)",
        rusqlite::params![id, input.workspace_id, input.name, input.query_json, input.group_by, input.mode, now],
    )
    .map_err(|e| e.to_string())?;
    get_saved_view(conn, &id)
}

/// Save the fields the caller actually edited. `baseline` is the view as the
/// caller loaded it; anything equal in both is left alone, so a value another
/// device changed in the meantime survives an edit to an unrelated field.
/// `workspace_id` is deliberately not one of the columns this writes — a view
/// changing workspace is new capability nothing here asks for.
pub fn update_saved_view(
    conn: &Connection,
    v: SavedView,
    baseline: SavedView,
) -> Result<SavedView, String> {
    let now = now_iso();
    let mut set = SetClause::new();
    set.set("name", v.name.clone(), baseline.name.clone());
    set.set(
        "query_json",
        v.query_json.clone(),
        baseline.query_json.clone(),
    );
    set.set("group_by", v.group_by.clone(), baseline.group_by.clone());
    set.set("mode", v.mode.clone(), baseline.mode.clone());
    set.set("sort_order", v.sort_order, baseline.sort_order);
    if !set.is_empty() {
        let changed = set.apply(conn, "saved_views", &v.id, &now)?;
        if changed == 0 {
            return Err(format!("saved view {} not found", v.id));
        }
    }
    get_saved_view(conn, &v.id)
}

/// Soft delete by stamping `deleted_at`, matching every other entity in this file.
pub fn delete_saved_view(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE saved_views SET deleted_at=?2, updated_at=?2 WHERE deleted_at IS NULL AND id=?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("saved view {id} not found"));
    }
    Ok(())
}

// ---- invoice exports ----

fn map_invoice_export(row: &Row) -> rusqlite::Result<InvoiceExport> {
    Ok(InvoiceExport {
        id: row.get("id")?,
        client_id: row.get("client_id")?,
        month: row.get("month")?,
        provider: row.get("provider")?,
        external_id: row.get("external_id")?,
        total_cents: row.get("total_cents")?,
        currency: row.get("currency")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

pub fn list_invoice_exports(
    conn: &Connection,
    client_id: Option<&str>,
) -> Result<Vec<InvoiceExport>, String> {
    // Two prepared statements rather than one with an `?1 IS NULL OR` clause:
    // the filtered form can use idx_invoice_exports_client_month, the combined
    // one cannot.
    let rows = match client_id {
        Some(id) => {
            let mut stmt = conn
                .prepare(
                    "SELECT * FROM invoice_exports WHERE client_id = ?1 AND deleted_at IS NULL \
                     ORDER BY created_at DESC",
                )
                .map_err(|e| e.to_string())?;
            let mapped = stmt
                .query_map([id], map_invoice_export)
                .map_err(|e| e.to_string())?;
            mapped.collect::<rusqlite::Result<Vec<_>>>()
        }
        None => {
            let mut stmt = conn
                .prepare("SELECT * FROM invoice_exports WHERE deleted_at IS NULL ORDER BY created_at DESC")
                .map_err(|e| e.to_string())?;
            let mapped = stmt
                .query_map([], map_invoice_export)
                .map_err(|e| e.to_string())?;
            mapped.collect::<rusqlite::Result<Vec<_>>>()
        }
    };
    rows.map_err(|e| e.to_string())
}

pub fn create_invoice_export(
    conn: &Connection,
    input: NewInvoiceExport,
) -> Result<InvoiceExport, String> {
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO invoice_exports
             (id, client_id, month, provider, external_id, total_cents, currency, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, NULL)",
        rusqlite::params![id, input.client_id, input.month, input.provider, input.external_id, input.total_cents, input.currency, now],
    )
    .map_err(|e| e.to_string())?;
    conn.query_row(
        "SELECT * FROM invoice_exports WHERE id = ?1",
        [&id],
        map_invoice_export,
    )
    .map_err(|e| e.to_string())
}

#[cfg(test)]
#[path = "db_tests.rs"]
mod tests;
