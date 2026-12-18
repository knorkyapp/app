//! Wiping and rebuilding the database.

use super::*;

use crate::test_rows::{self as rows, text};

/// Live (not soft-deleted) rows in `table`.
fn live_rows(conn: &Connection, table: &str) -> i64 {
    conn.query_row(
        &format!("SELECT count(*) FROM {table} WHERE deleted_at IS NULL"),
        [],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn wipe_all_data_clears_every_table() {
    let c = mem();
    let task = rows::task_tree(&c);
    rows::insert(
        &c,
        "time_entries",
        &[
            ("task_id", text(&task)),
            ("end_time", rusqlite::types::Value::Null),
        ],
    );

    wipe_all_data(&c).unwrap();

    for table in ["clients", "projects", "tasks", "time_entries"] {
        assert_eq!(count_rows(&c, table), 0, "{table}");
    }
}

/// `tags` and `saved_views` reference `workspaces(id)` without `ON DELETE
/// CASCADE`, so wiping without deleting them first would abort the final
/// `DELETE FROM workspaces` with a foreign-key violation.
#[test]
fn wipe_all_data_clears_tags_and_saved_views() {
    let c = mem();
    let ws = rows::workspace(&c);
    rows::insert(&c, "tags", &[("workspace_id", text(&ws))]);
    rows::insert(&c, "saved_views", &[("workspace_id", text(&ws))]);

    wipe_all_data(&c).unwrap();

    for table in ["tags", "saved_views", "workspaces"] {
        assert_eq!(count_rows(&c, table), 0, "{table}");
    }
}

#[test]
fn rebuild_database_recreates_schema_and_clears_data() {
    let c = mem();
    // simulate schema drift: an OLD time_entries table missing duration_ms, with a row
    c.execute_batch(
        "DROP TABLE time_entries;
         CREATE TABLE time_entries (
           id TEXT PRIMARY KEY, task_id TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
           start_time TEXT NOT NULL, end_time TEXT,
           created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);",
    )
    .unwrap();
    c.execute(
        "INSERT INTO time_entries (id, task_id, note, start_time, end_time, created_at, updated_at, deleted_at)
         VALUES ('e1', 't1', '', '2026-06-01T08:00:00.000Z', NULL, '2026-06-01T08:00:00.000Z', '2026-06-01T08:00:00.000Z', NULL)",
        [],
    )
    .unwrap();
    let ws = rows::workspace(&c);
    rows::client(&c, &ws);
    assert_eq!(live_rows(&c, "clients"), 1);

    rebuild_database(&c).unwrap();

    // schema repaired: duration_ms is back
    let cols: Vec<String> = c
        .prepare("PRAGMA table_info(time_entries)")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert!(cols.iter().any(|name| name == "duration_ms"));
    // all data gone
    assert_eq!(count_rows(&c, "clients"), 0);
    assert_eq!(count_rows(&c, "time_entries"), 0);
}

#[test]
fn rebuild_database_drops_tags_and_saved_views() {
    let c = mem();
    let ws = rows::workspace(&c);
    rows::insert(&c, "tags", &[("workspace_id", text(&ws))]);
    rows::insert(&c, "saved_views", &[("workspace_id", text(&ws))]);

    rebuild_database(&c).unwrap();

    assert_eq!(count_rows(&c, "tags"), 0);
    assert_eq!(count_rows(&c, "saved_views"), 0);
}

#[test]
fn rebuild_database_drops_client_goals() {
    let c = mem();
    let ws = rows::workspace(&c);
    let client = rows::client(&c, &ws);
    rows::insert(&c, "client_goals", &[("client_id", text(&client))]);

    rebuild_database(&c).unwrap();

    assert_eq!(count_rows(&c, "client_goals"), 0);
}

#[test]
fn rebuild_database_leaves_the_file_at_the_latest_version() {
    let c = mem();
    let ws = rows::workspace(&c);
    let client = rows::client(&c, &ws);
    rows::insert(&c, "invoice_exports", &[("client_id", text(&client))]);

    rebuild_database(&c).unwrap();

    assert_eq!(
        crate::migrations::current_version(&c).unwrap(),
        crate::migrations::latest_version()
    );
    // the tables are really there, not merely recorded as migrated
    assert_eq!(count_rows(&c, "clients"), 0);
    assert_eq!(count_rows(&c, "workspaces"), 0);
    // "Empty" has to mean empty: invoice_exports references clients(id),
    // and it is the guard against billing a month twice. Left behind, it
    // points at clients that no longer exist and silently blocks an export.
    assert_eq!(
        count_rows(&c, "invoice_exports"),
        0,
        "a rebuilt database must not keep invoice exports"
    );
}

#[test]
fn rebuild_database_restamps_the_baseline_revision() {
    let c = mem();
    // a file built from an older schema.sql, which is what rebuild exists to fix
    c.execute(
        "UPDATE baseline_revision SET revision = ?1",
        [crate::migrations::BASELINE_REVISION - 1],
    )
    .unwrap();

    rebuild_database(&c).unwrap();

    assert_eq!(
        crate::migrations::stored_baseline(&c).unwrap(),
        Some(crate::migrations::BASELINE_REVISION),
        "rebuilding is the documented recovery, so it must actually recover"
    );
    // and the database is usable, not merely restamped
    assert_eq!(count_rows(&c, "workspaces"), 0);
}

#[test]
fn rebuild_database_reenables_foreign_keys_when_the_drop_batch_fails() {
    // Turn `tags` into something `DROP TABLE` cannot touch, so the batch
    // that opens "PRAGMA foreign_keys = OFF;" fails partway through —
    // before `init()` ever runs to turn it back on.
    let c = mem();
    c.execute_batch("DROP TABLE tags; CREATE VIEW tags AS SELECT 1 AS id;")
        .unwrap();

    let err = rebuild_database(&c).unwrap_err();
    assert!(err.to_lowercase().contains("view"), "{err}");

    let fk_on: i64 = c
        .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        fk_on, 1,
        "foreign_keys must be re-enabled even when the rebuild fails partway"
    );
}

#[test]
fn wipe_all_data_clears_invoice_exports() {
    let c = mem();
    let ws = rows::workspace(&c);
    let client = rows::client(&c, &ws);
    rows::insert(&c, "invoice_exports", &[("client_id", text(&client))]);

    wipe_all_data(&c).unwrap();

    assert_eq!(
        count_rows(&c, "invoice_exports"),
        0,
        "dropping all data must drop the export history with it"
    );
}

#[test]
fn wipe_all_data_clears_sync_rejections() {
    let c = mem();
    c.execute(
        "INSERT INTO sync_rejections (table_name, row_id, op, code, reason, rejected_at)
         VALUES ('workspaces', 'w1', 'PUT', 400, 'bad', '2026-01-01T00:00:00.000Z')",
        [],
    )
    .unwrap();

    wipe_all_data(&c).unwrap();

    assert_eq!(
        count_rows(&c, "sync_rejections"),
        0,
        "rebuild treats the rejection log as data; wipe must clear it too"
    );
}

#[test]
fn wipe_synced_data_keeps_sync_rejections_and_clears_the_rows() {
    let c = mem();
    let ws = rows::workspace(&c);
    rows::client(&c, &ws);
    c.execute(
        "INSERT INTO sync_rejections (table_name, row_id, op, code, reason, rejected_at)
         VALUES ('workspaces', 'w1', 'PUT', 0, 'kept', '2026-01-01T00:00:00.000Z')",
        [],
    )
    .unwrap();

    wipe_synced_data(&c).unwrap();

    assert_eq!(count_rows(&c, "workspaces"), 0);
    assert_eq!(count_rows(&c, "clients"), 0);
    assert_eq!(
        count_rows(&c, "sync_rejections"),
        1,
        "the not-saved list stays"
    );
}

// ---- wipe/rebuild vs. sync's CRUD triggers ----
//
// These four need a real database under PowerSync — `ps_crud` and
// `powersync_create_raw_table_crud_trigger` exist only there, the same
// reason `sync::triggers`'s own tests open one instead of using `mem()`.

#[tokio::test]
async fn wipe_refuses_while_triggers_exist_and_deletes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let opened = open(dir.path().join("z.db")).await.unwrap();
    let conn = opened.db.writer().await.unwrap();
    crate::sync::triggers::install(&conn).unwrap();
    let ws = rows::workspace(&conn);
    conn.execute("DELETE FROM ps_crud", []).unwrap(); // only what the refused wipe would add counts

    let err = wipe_all_data(&conn).unwrap_err();
    assert!(err.starts_with("SYNC_ACTIVE"), "{err}");

    let survivor: String = conn
        .query_row("SELECT id FROM workspaces", [], |r| r.get(0))
        .unwrap();
    assert_eq!(survivor, ws, "the workspace must survive the refusal");
    let queued_deletes: i64 = conn
        .query_row(
            "SELECT count(*) FROM ps_crud WHERE data LIKE '%\"op\":\"DELETE\"%'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        queued_deletes, 0,
        "a refused wipe must not queue anything to delete on other devices"
    );
}

#[tokio::test]
async fn wipe_works_when_signed_out() {
    let dir = tempfile::tempdir().unwrap();
    let opened = open(dir.path().join("z.db")).await.unwrap();
    let conn = opened.db.writer().await.unwrap();
    assert!(!crate::sync::triggers::installed(&conn).unwrap());
    let ws = rows::workspace(&conn);
    rows::client(&conn, &ws);

    wipe_all_data(&conn).unwrap();

    assert_eq!(count_rows(&conn, "workspaces"), 0);
    assert_eq!(count_rows(&conn, "clients"), 0);
}

#[tokio::test]
async fn rebuild_keeps_triggers_that_existed() {
    let dir = tempfile::tempdir().unwrap();
    let opened = open(dir.path().join("z.db")).await.unwrap();
    let conn = opened.db.writer().await.unwrap();
    crate::sync::triggers::install(&conn).unwrap();

    rebuild_database(&conn).unwrap();

    assert!(crate::sync::triggers::installed(&conn).unwrap());
    for table in crate::sync::schema::SYNCED_TABLES {
        let total: i64 = ["insert", "update", "delete"]
            .iter()
            .map(|op| {
                conn.query_row(
                    "SELECT count(*) FROM sqlite_master WHERE type = 'trigger' AND name = ?1",
                    [format!("sync_crud_{table}_{op}")],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap()
            })
            .sum();
        assert_eq!(total, 3, "{table}");
    }
}

#[tokio::test]
async fn rebuild_does_not_create_triggers_that_did_not_exist() {
    let dir = tempfile::tempdir().unwrap();
    let opened = open(dir.path().join("z.db")).await.unwrap();
    let conn = opened.db.writer().await.unwrap();
    assert!(!crate::sync::triggers::installed(&conn).unwrap());

    rebuild_database(&conn).unwrap();

    assert!(!crate::sync::triggers::installed(&conn).unwrap());
}

fn count_rows(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

#[test]
fn wipe_and_rebuild_clear_breaks() {
    let c = mem();
    rows::insert(&c, "breaks", &[]);
    wipe_all_data(&c).unwrap();
    assert_eq!(count_rows(&c, "breaks"), 0);

    rows::insert(&c, "breaks", &[]);
    rebuild_database(&c).unwrap();
    assert_eq!(count_rows(&c, "breaks"), 0);
}

#[test]
fn wipe_and_rebuild_clear_working_days() {
    let c = mem();
    rows::insert(&c, "working_days", &[]);
    wipe_all_data(&c).unwrap();
    assert_eq!(count_rows(&c, "working_days"), 0);

    rows::insert(&c, "working_days", &[]);
    rebuild_database(&c).unwrap();
    assert_eq!(count_rows(&c, "working_days"), 0);
}

/// A file a newer build wrote, opened as it is: rebuilding it here would drop
/// only the tables this build knows. Refused before anything is dropped.
#[test]
fn rebuild_refuses_a_file_a_newer_build_wrote() {
    let c = mem();
    rows::task_tree(&c);
    c.execute("UPDATE schema_version SET version = version + 1", [])
        .unwrap();

    let err = rebuild_database(&c).unwrap_err();

    assert!(err.starts_with("NEWER_SCHEMA"), "{err}");
    assert_eq!(count_rows(&c, "tasks"), 1, "nothing was dropped");
}
