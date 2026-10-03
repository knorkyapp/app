//! Wiping and rebuilding the database.

use super::*;

#[test]
fn wipe_all_data_clears_every_table() {
    let c = mem();
    let ws = make_workspace(&c);
    let cust = create_client(&c, sample_client(&ws)).unwrap();
    let p = create_project(
        &c,
        NewProject {
            workspace_id: ws.clone(),
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: Some(cust.id.clone()),
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    let t = create_task(
        &c,
        NewTask {
            project_id: p.id.clone(),
            title: "Build".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap();
    start_timer(&c, &t.id, "", "device-a").unwrap();

    wipe_all_data(&c).unwrap();

    assert_eq!(list_all_clients(&c).unwrap().len(), 0);
    assert_eq!(list_all_projects(&c).unwrap().len(), 0);
    assert_eq!(
        list_tasks(
            &c,
            TaskFilter {
                project_id: None,
                include_done: true,
            },
        )
        .unwrap()
        .len(),
        0
    );
    assert!(get_running_entries(&c).unwrap().is_empty());
}

/// `tags` and `saved_views` reference `workspaces(id)` without `ON DELETE
/// CASCADE`, so wiping without deleting them first would abort the final
/// `DELETE FROM workspaces` with a foreign-key violation.
#[test]
fn wipe_all_data_clears_tags_and_saved_views() {
    let c = mem();
    let ws = create_workspace(&c, new_workspace_fixture()).unwrap();
    create_tag(
        &c,
        NewTag {
            workspace_id: ws.id.clone(),
            name: "urgent".into(),
            color: "#ff0000".into(),
        },
    )
    .unwrap();
    create_saved_view(
        &c,
        NewSavedView {
            workspace_id: ws.id.clone(),
            name: "August retainer".into(),
            query_json: "{}".into(),
            group_by: "client".into(),
            mode: "overview".into(),
        },
    )
    .unwrap();

    wipe_all_data(&c).unwrap();

    assert!(list_all_tags(&c).unwrap().is_empty());
    assert!(list_saved_views(&c).unwrap().is_empty());
    assert!(list_all_workspaces(&c).unwrap().is_empty());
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
    let ws = make_workspace(&c);
    create_client(&c, sample_client(&ws)).unwrap();
    assert_eq!(list_all_clients(&c).unwrap().len(), 1);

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
    assert_eq!(list_all_clients(&c).unwrap().len(), 0);
    assert!(get_running_entries(&c).unwrap().is_empty());
}

#[test]
fn rebuild_database_drops_tags_and_saved_views() {
    let c = mem();
    let ws = create_workspace(&c, new_workspace_fixture()).unwrap();
    create_tag(
        &c,
        NewTag {
            workspace_id: ws.id.clone(),
            name: "urgent".into(),
            color: "#ff0000".into(),
        },
    )
    .unwrap();
    create_saved_view(
        &c,
        NewSavedView {
            workspace_id: ws.id.clone(),
            name: "August retainer".into(),
            query_json: "{}".into(),
            group_by: "client".into(),
            mode: "overview".into(),
        },
    )
    .unwrap();

    rebuild_database(&c).unwrap();

    assert!(list_all_tags(&c).unwrap().is_empty());
    assert!(list_saved_views(&c).unwrap().is_empty());
}

#[test]
fn rebuild_database_drops_client_goals() {
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![NewClientGoal {
        id: None,
        label: "a".into(),
        minutes: 3600,
    }];
    create_client(&c, input).unwrap();

    rebuild_database(&c).unwrap();

    let remaining: i64 = c
        .query_row("SELECT COUNT(*) FROM client_goals", [], |r| r.get(0))
        .unwrap();
    assert_eq!(remaining, 0);
}

#[test]
fn rebuild_database_leaves_the_file_at_the_latest_version() {
    let c = mem();
    let ws = make_workspace(&c);
    let client = create_client(&c, sample_client(&ws)).unwrap();
    create_invoice_export(&c, sample_invoice_export(&client.id)).unwrap();

    rebuild_database(&c).unwrap();

    assert_eq!(
        crate::migrations::current_version(&c).unwrap(),
        crate::migrations::latest_version()
    );
    // the tables are really there, not merely recorded as migrated
    assert_eq!(list_all_clients(&c).unwrap().len(), 0);
    assert_eq!(list_all_workspaces(&c).unwrap().len(), 0);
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
    assert_eq!(list_all_workspaces(&c).unwrap().len(), 0);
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
    let ws = make_workspace(&c);
    let client = create_client(&c, sample_client(&ws)).unwrap();
    create_invoice_export(&c, sample_invoice_export(&client.id)).unwrap();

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
    let ws = make_workspace(&c);
    create_client(&c, sample_client(&ws)).unwrap();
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
    let ws = make_workspace(&conn);
    conn.execute("DELETE FROM ps_crud", []).unwrap(); // only what the refused wipe would add counts

    let err = wipe_all_data(&conn).unwrap_err();
    assert!(err.starts_with("SYNC_ACTIVE"), "{err}");

    assert_eq!(
        list_all_workspaces(&conn).unwrap().len(),
        1,
        "the workspace must survive the refusal"
    );
    assert_eq!(get_workspace(&conn, &ws).unwrap().id, ws);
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
    let ws = make_workspace(&conn);
    create_client(&conn, sample_client(&ws)).unwrap();

    wipe_all_data(&conn).unwrap();

    assert!(list_all_workspaces(&conn).unwrap().is_empty());
    assert!(list_all_clients(&conn).unwrap().is_empty());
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

fn sample_invoice_export(client_id: &str) -> NewInvoiceExport {
    NewInvoiceExport {
        client_id: client_id.to_string(),
        month: "2026-09".into(),
        provider: "lexware".into(),
        external_id: "inv-1".into(),
        total_cents: 123_456,
        currency: "EUR".into(),
    }
}

fn count_rows(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}
