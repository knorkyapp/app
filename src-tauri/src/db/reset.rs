//! The Danger-zone resets: deleting every row, and rebuilding the schema.

use rusqlite::Connection;

use super::init;

/// What `wipe_all_data` returns when sync's CRUD triggers are installed. The
/// frontend (`danger.vue`) matches on this prefix and shows
/// `settings.dropAllDataSignedIn` instead of the generic error.
pub const SYNC_ACTIVE_WIPE: &str =
    "SYNC_ACTIVE: sign out before deleting all data — while signed in, this would delete it on every device";

/// What `rebuild_database` returns for a file a newer build wrote. The
/// frontend (`danger.vue`) matches on the prefix.
pub const NEWER_SCHEMA_REBUILD: &str =
    "NEWER_SCHEMA: a newer version wrote this database; update before rebuilding it";

/// Refuse a rebuild of a file a newer build wrote, opened as it is: this
/// build would drop only the tables it knows and rebuild them at its own,
/// older version, leaving the newer tables behind for the newer build to trip
/// over. Checked before anything is dropped.
pub fn refuse_if_schema_ahead(conn: &Connection) -> Result<(), String> {
    if crate::migrations::current_version(conn)? > crate::migrations::latest_version() {
        return Err(NEWER_SCHEMA_REBUILD.to_string());
    }
    Ok(())
}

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
         DELETE FROM notes;
         DELETE FROM agent_work;
         DELETE FROM account_settings;
         DELETE FROM dashboard_widgets;
         DELETE FROM breaks;
         DELETE FROM working_days;
         -- no ON DELETE CASCADE on these two: children before parents
         DELETE FROM task_field_values;
         DELETE FROM time_entries;
         DELETE FROM tasks;
         DELETE FROM projects;
         DELETE FROM client_goals;
         DELETE FROM clients;
         DELETE FROM saved_views;
         DELETE FROM task_fields;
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
    refuse_if_schema_ahead(conn)?;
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
         DROP TABLE IF EXISTS notes;
         DROP TABLE IF EXISTS agent_work;
         DROP TABLE IF EXISTS account_settings;
         DROP TABLE IF EXISTS dashboard_widgets;
         DROP TABLE IF EXISTS breaks;
         DROP TABLE IF EXISTS working_days;
         DROP TABLE IF EXISTS task_links;
         DROP TABLE IF EXISTS task_tags;
         DROP TABLE IF EXISTS task_field_values;
         DROP TABLE IF EXISTS task_fields;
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
         DROP TABLE IF EXISTS schema_compat;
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
