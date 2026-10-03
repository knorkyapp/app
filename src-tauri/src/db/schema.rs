//! The baseline schema (migration 1) and the additive repairs that bring an
//! older file up to it.

use rusqlite::Connection;

use super::{new_id, now_iso, SCHEMA};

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
pub(super) fn ensure_saved_view_mode_column(conn: &Connection) -> Result<(), String> {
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
pub(super) fn ensure_client_lexware_columns(conn: &Connection) -> Result<(), String> {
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
