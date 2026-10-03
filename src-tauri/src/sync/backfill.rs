//! The first-sign-in back-fill: queue every row that already exists locally so
//! a device with offline history uploads it once it signs in.
//!
//! `triggers.rs`'s CRUD triggers only fire on writes made *after* they are
//! installed — a device that tracked time for months before ever signing in
//! would otherwise never upload any of it. The server treats a
//! back-filled `PUT` specially: it must not clobber a newer value the server
//! already has, and `'backfill'` metadata is the only way it can tell such a
//! `PUT` apart from an ordinary one. Raw-table triggers never set metadata;
//! only this module does.

use rusqlite::{params_from_iter, Connection};
use sea_query::{Asterisk, Expr, Func, Query};

use super::schema::{table_columns, SYNCED_TABLES};
use crate::db::{sql, with_savepoint};

const SAVEPOINT: &str = "sync_backfill";

/// Kept in step with `schema::EXTRA_COLUMN`, which is private to that module.
const EXTRA_COLUMN: &str = "_extra";

/// Queue one `PUT`, tagged `'backfill'`, for every row already stored in every
/// synced table — parents before children, in `SYNCED_TABLES`'s order, so a
/// server applying them in the order they arrive never sees a child before
/// its parent. Returns the number of rows queued.
///
/// All or nothing: everything runs inside one `SAVEPOINT`, so a failure
/// partway through (a table missing, a locked file) leaves the upload queue
/// exactly as it was before this ran, rather than half back-filled.
///
/// Soft-deleted rows are queued too, on purpose: there is no `WHERE deleted_at
/// IS NULL` on any of the per-table SELECTs. A tombstone is a row like any
/// other as far as the server is concerned, and it is the only way the server
/// ever learns a row was deleted locally before this device ever signed in —
/// excluding it here would leave that deletion stuck on this device forever.
pub fn queue_backfill(conn: &Connection) -> Result<usize, String> {
    with_savepoint(conn, SAVEPOINT, || {
        let mut queued = 0usize;
        for table in SYNCED_TABLES {
            queued += queue_table(conn, table, None)?;
        }
        Ok(queued)
    })
}

/// [`queue_backfill`] for just these rows, `(table, id)`: the same `'backfill'`
/// `PUT` with the row as it is now, parents before children. A row that no
/// longer exists is skipped. Returns the number of rows queued.
///
/// For a resync that had to drop the upload queue: an insert still waiting
/// there has never reached the server, so it is queued again this way.
pub fn queue_backfill_rows(conn: &Connection, rows: &[(String, String)]) -> Result<usize, String> {
    with_savepoint(conn, SAVEPOINT, || {
        let mut queued = 0usize;
        for table in SYNCED_TABLES {
            let ids: Vec<&str> = rows
                .iter()
                .filter(|(t, _)| t == table)
                .map(|(_, id)| id.as_str())
                .collect();
            if ids.is_empty() {
                continue;
            }
            let ids = serde_json::to_string(&ids).map_err(|e| e.to_string())?;
            queued += queue_table(conn, table, Some(&ids))?;
        }
        Ok(queued)
    })
}

/// Queues `table`'s rows — all of them, or those whose id is in `ids`, a JSON
/// array. Tasks go parents first: a subtask may have been moved under a
/// task created after it, and the server refuses a row whose parent it does
/// not have yet.
fn queue_table(conn: &Connection, table: &str, ids: Option<&str>) -> Result<usize, String> {
    // `table` and every column name below come from `SYNCED_TABLES`/
    // schema.sql, never user input, so building SQL by formatting them in
    // is safe — every *value* still goes through `json_object`, read by
    // SQLite itself rather than interpolated as text, and `ids` is bound.
    //
    // Plain SQL, not `sea_query`: a recursive CTE ahead of an INSERT into
    // PowerSync's `powersync_crud` virtual table, with `json_object` over a
    // generated column list, would be custom expressions nearly throughout.
    let columns: Vec<String> = table_columns(table)
        .into_iter()
        .filter(|c| c != "id" && c != EXTRA_COLUMN)
        .collect();
    let pairs = columns
        .iter()
        .map(|c| format!("'{c}', {c}"))
        .collect::<Vec<_>>()
        .join(", ");
    let only = if ids.is_some() {
        "WHERE id IN (SELECT value FROM json_each(?1))"
    } else {
        ""
    };
    let (with, order) = if table == "tasks" {
        (TASK_DEPTH, TASK_ORDER)
    } else {
        ("", "")
    };
    let sql = format!(
        "{with}
         INSERT INTO powersync_crud (op, id, type, data, metadata)
         SELECT 'PUT', id, '{table}', json_object({pairs}), 'backfill'
         FROM {table} {only} {order}"
    );
    let queued = match ids {
        Some(ids) => conn.execute(&sql, [ids]),
        None => conn.execute(&sql, []),
    };
    queued.map_err(|e| format!("queuing the back-fill for {table}: {e}"))
}

/// Every task's depth below a top-level task (or below a parent that is not
/// on this device). Bounded, so a parent cycle cannot recurse for ever.
const TASK_DEPTH: &str = "WITH RECURSIVE task_depth(id, depth) AS (
           SELECT id, 0 FROM tasks
           WHERE parent_id IS NULL OR parent_id NOT IN (SELECT id FROM tasks)
           UNION ALL
           SELECT tasks.id, task_depth.depth + 1 FROM tasks
           JOIN task_depth ON tasks.parent_id = task_depth.id
           WHERE task_depth.depth < 1000
         )";

/// Shallowest first; a task in a cycle, which has no depth, goes last.
const TASK_ORDER: &str = "ORDER BY coalesce(
           (SELECT max(depth) FROM task_depth WHERE task_depth.id = tasks.id),
           1000000
         ), rowid";

/// The name `App.vue`'s `ensureDefault` (`src/stores/workspaces.ts`) gives the
/// workspace it seeds on every fresh install before anything else runs. Kept
/// in sync by hand — the frontend has no constant to import from Rust.
const DEFAULT_WORKSPACE_NAME: &str = "My Workspace";

/// Whether the local database's lone synced row is exactly that seeded
/// workspace, never touched by the user: same name, no hourly rate configured,
/// and an `updated_at` that never moved past `created_at`. Every other synced
/// table has a foreign key back to a workspace, directly or through one, so a
/// grand total of exactly one row across every synced table can only be a
/// workspace — but it is not automatically *this* one: the user may have
/// renamed it or given it a rate without ever creating a second row.
fn is_untouched_seed_workspace(conn: &Connection) -> Result<bool, String> {
    conn.query_row(
        "SELECT 1 FROM workspaces \
         WHERE name = ?1 AND updated_at = created_at AND hourly_rate_cents IS NULL",
        [DEFAULT_WORKSPACE_NAME],
        |_| Ok(true),
    )
    .or_else(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => Ok(false),
        other => Err(other.to_string()),
    })
}

/// How many synced rows the local database holds — the signal a first sign-in
/// uses to decide whether to ask the user how to merge local data with
/// whatever the account already has on the server.
///
/// A brand-new install is not really empty: `App.vue`'s `ensureDefault` seeds
/// exactly one workspace on every launch before anything else runs, because
/// the rest of the app assumes at least one exists. Left uncorrected, that row
/// would make the very first launch on a fresh machine look like it already
/// has local history to merge, when the user has made nothing yet. But a
/// total of one is only ever that *untouched* seed workspace — renamed, or
/// given a rate, it is data the user actually created and must count.
pub fn local_row_count(conn: &Connection) -> Result<i64, String> {
    let mut total = 0i64;
    for table in SYNCED_TABLES {
        let count = Query::select()
            .expr(Func::count(Expr::col(Asterisk)))
            .from(table)
            .to_owned();
        let (sql, params) = sql::build(&count)?;
        let n: i64 = conn
            .query_row(&sql, params_from_iter(params), |r| r.get(0))
            .map_err(|e| e.to_string())?;
        total += n;
    }
    if total == 1 && is_untouched_seed_workspace(conn)? {
        return Ok(0);
    }
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::collections::{BTreeSet, HashMap};

    use crate::db::{self, Opened};
    use crate::models::{
        NewClient, NewClientGoal, NewEntry, NewInvoiceExport, NewProject, NewSavedView, NewTag,
        NewTask, NewTaskLink, NewWorkspace, Task, Workspace,
    };
    use crate::sync::triggers;

    /// A real database under PowerSync — `ps_crud` and `powersync_crud` exist
    /// only there. The directory is returned so it outlives the database.
    async fn open_db() -> (tempfile::TempDir, Opened) {
        let dir = tempfile::tempdir().unwrap();
        let opened = db::open(dir.path().join("z.db")).await.unwrap();
        (dir, opened)
    }

    fn count_rows(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    }

    /// The workspace `App.vue`'s `ensureDefault` seeds on a fresh install —
    /// same name and colour, nothing else set. `local_row_count` must treat a
    /// database holding only this row as empty.
    fn default_style_workspace() -> NewWorkspace {
        NewWorkspace {
            name: "My Workspace".into(),
            color: "#3257e8".into(),
            icon: String::new(),
            organization_id: None,
            hourly_rate_cents: None,
            currency: "EUR".into(),
            sort_order: 0,
        }
    }

    fn sample_workspace() -> NewWorkspace {
        NewWorkspace {
            name: "WS".into(),
            color: "#123456".into(),
            icon: String::new(),
            organization_id: None,
            hourly_rate_cents: None,
            currency: "EUR".into(),
            sort_order: 0,
        }
    }

    fn sample_client(workspace_id: &str) -> NewClient {
        NewClient {
            workspace_id: workspace_id.to_string(),
            name: "Acme".into(),
            color: "#ff0000".into(),
            icon: String::new(),
            hourly_rate_cents: None,
            currency: "EUR".into(),
            lexware_contact_id: None,
            tax_type: "net".into(),
            tax_rate_percentage: 19.0,
            goals: vec![],
        }
    }

    fn sample_project(workspace_id: &str, client_id: &str) -> NewProject {
        NewProject {
            workspace_id: workspace_id.to_string(),
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: Some(client_id.to_string()),
            hourly_rate_cents: None,
        }
    }

    fn sample_task(project_id: &str) -> NewTask {
        NewTask {
            project_id: project_id.to_string(),
            title: "Ship it".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        }
    }

    fn sample_entry(task_id: &str) -> NewEntry {
        NewEntry {
            task_id: task_id.to_string(),
            start_time: "2026-01-01T09:00:00.000Z".into(),
            end_time: "2026-01-01T10:00:00.000Z".into(),
            note: String::new(),
        }
    }

    #[tokio::test]
    async fn backfill_queues_exactly_one_put_per_existing_row_in_every_table() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();

        // One row in every one of the eleven synced tables: a workspace, a
        // client with a goal, a project, a task carrying a tag and a link, a
        // finished time entry, a saved view, an invoice export.
        let ws = db::create_workspace(&conn, sample_workspace()).unwrap();
        let mut client_input = sample_client(&ws.id);
        client_input.goals = vec![NewClientGoal {
            id: None,
            label: "Retainer".into(),
            minutes: 600,
        }];
        let client = db::create_client(&conn, client_input).unwrap();
        let project = db::create_project(&conn, sample_project(&ws.id, &client.id)).unwrap();
        let tag = db::create_tag(
            &conn,
            NewTag {
                workspace_id: ws.id.clone(),
                name: "urgent".into(),
                color: "#111111".into(),
            },
        )
        .unwrap();
        let mut task_input = sample_task(&project.id);
        task_input.tag_ids = vec![tag.id.clone()];
        let task = db::create_task(&conn, task_input).unwrap();
        db::link_task(
            &conn,
            &task.id,
            NewTaskLink {
                source: "github".into(),
                external_id: "42".into(),
                identifier: "#42".into(),
                url: "https://example.invalid/42".into(),
            },
        )
        .unwrap();
        db::create_entry(&conn, sample_entry(&task.id)).unwrap();
        db::create_saved_view(
            &conn,
            NewSavedView {
                workspace_id: ws.id.clone(),
                name: "August retainer".into(),
                query_json: "{}".into(),
                group_by: "client".into(),
                mode: "overview".into(),
            },
        )
        .unwrap();
        db::create_invoice_export(
            &conn,
            NewInvoiceExport {
                client_id: client.id.clone(),
                month: "2026-01".into(),
                provider: "lexware".into(),
                external_id: "inv-1".into(),
                total_cents: 12_000,
                currency: "EUR".into(),
            },
        )
        .unwrap();

        let per_table: HashMap<&str, i64> = SYNCED_TABLES
            .iter()
            .map(|t| (*t, count_rows(&conn, t)))
            .collect();
        let total: i64 = per_table.values().sum();
        assert_eq!(
            total, 11,
            "expected one row in each of the 11 synced tables: {per_table:?}"
        );

        // Install the ordinary CRUD triggers too, the way sign-in would: the
        // back-fill must queue every *existing* row on its own, not rely on
        // whatever the triggers already happened to queue.
        triggers::install(&conn).unwrap();
        conn.execute("DELETE FROM ps_crud", []).unwrap();

        let queued = queue_backfill(&conn).unwrap();
        assert_eq!(queued as i64, total);

        let mut stmt = conn.prepare("SELECT data FROM ps_crud").unwrap();
        let entries: Vec<serde_json::Value> = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .unwrap()
            .map(|s| serde_json::from_str(&s.unwrap()).unwrap())
            .collect();
        assert_eq!(entries.len(), 11);

        let mut by_type: HashMap<String, i64> = HashMap::new();
        for entry in &entries {
            assert_eq!(entry["op"], "PUT", "{entry}");
            assert_eq!(entry["metadata"], "backfill", "{entry}");
            *by_type
                .entry(entry["type"].as_str().unwrap().to_string())
                .or_insert(0) += 1;
        }
        for (table, count) in &per_table {
            assert_eq!(by_type.get(*table).copied().unwrap_or(0), *count, "{table}");
        }
    }

    #[tokio::test]
    async fn backfill_queues_parents_before_children() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();

        let ws = db::create_workspace(&conn, sample_workspace()).unwrap();
        let client = db::create_client(&conn, sample_client(&ws.id)).unwrap();
        let project = db::create_project(&conn, sample_project(&ws.id, &client.id)).unwrap();
        let task = db::create_task(&conn, sample_task(&project.id)).unwrap();
        db::create_entry(&conn, sample_entry(&task.id)).unwrap();

        triggers::install(&conn).unwrap();
        conn.execute("DELETE FROM ps_crud", []).unwrap();
        queue_backfill(&conn).unwrap();

        let first_id_for = |row_type: &str| -> i64 {
            conn.query_row(
                "SELECT MIN(id) FROM ps_crud WHERE json_extract(data, '$.type') = ?1",
                [row_type],
                |r| r.get(0),
            )
            .unwrap()
        };

        let workspaces = first_id_for("workspaces");
        let clients = first_id_for("clients");
        let projects = first_id_for("projects");
        let tasks = first_id_for("tasks");
        let time_entries = first_id_for("time_entries");

        assert!(
            workspaces < clients,
            "workspaces {workspaces} !< clients {clients}"
        );
        assert!(
            clients < projects,
            "clients {clients} !< projects {projects}"
        );
        assert!(projects < tasks, "projects {projects} !< tasks {tasks}");
        assert!(
            tasks < time_entries,
            "tasks {tasks} !< time_entries {time_entries}"
        );
    }

    /// The order of `id`s the queue holds for `table`, oldest first.
    fn queued_ids(conn: &Connection, table: &str) -> Vec<String> {
        let mut stmt = conn
            .prepare("SELECT json_extract(data, '$.id') FROM ps_crud WHERE json_extract(data, '$.type') = ?1 ORDER BY id")
            .unwrap();
        let ids = stmt.query_map([table], |r| r.get(0)).unwrap();
        ids.collect::<Result<_, _>>().unwrap()
    }

    #[tokio::test]
    async fn backfill_queues_a_parent_task_before_a_subtask_created_earlier() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let ws = db::create_workspace(&conn, sample_workspace()).unwrap();
        let client = db::create_client(&conn, sample_client(&ws.id)).unwrap();
        let project = db::create_project(&conn, sample_project(&ws.id, &client.id)).unwrap();
        // Created first, then moved under a task created after it.
        let sub = db::create_task(&conn, sample_task(&project.id)).unwrap();
        let parent = db::create_task(&conn, sample_task(&project.id)).unwrap();
        let top = db::create_task(&conn, sample_task(&project.id)).unwrap();
        let moved = Task {
            parent_id: Some(parent.id.clone()),
            ..sub.clone()
        };
        db::update_task(&conn, moved, sub.clone()).unwrap();
        let moved = Task {
            parent_id: Some(top.id.clone()),
            ..parent.clone()
        };
        db::update_task(&conn, moved, parent.clone()).unwrap();

        triggers::install(&conn).unwrap();
        conn.execute("DELETE FROM ps_crud", []).unwrap();
        queue_backfill(&conn).unwrap();

        assert_eq!(queued_ids(&conn, "tasks"), vec![top.id, parent.id, sub.id]);
    }

    #[tokio::test]
    async fn backfill_of_given_rows_queues_only_those_that_still_exist_parents_first() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let ws = db::create_workspace(&conn, sample_workspace()).unwrap();
        let client = db::create_client(&conn, sample_client(&ws.id)).unwrap();
        let other = db::create_client(&conn, sample_client(&ws.id)).unwrap();
        triggers::install(&conn).unwrap();
        conn.execute("DELETE FROM ps_crud", []).unwrap();

        let rows = [
            ("clients".to_string(), client.id.clone()),
            ("workspaces".to_string(), ws.id.clone()),
            ("clients".to_string(), "gone".to_string()),
        ];
        let queued = queue_backfill_rows(&conn, &rows).unwrap();

        assert_eq!(queued, 2);
        assert_eq!(queued_ids(&conn, "workspaces"), vec![ws.id]);
        assert_eq!(
            queued_ids(&conn, "clients"),
            vec![client.id],
            "not {}",
            other.id
        );
        let first: String = conn
            .query_row("SELECT data FROM ps_crud ORDER BY id LIMIT 1", [], |r| {
                r.get(0)
            })
            .unwrap();
        let first: serde_json::Value = serde_json::from_str(&first).unwrap();
        assert_eq!(
            (first["type"].as_str(), first["op"].as_str()),
            (Some("workspaces"), Some("PUT"))
        );
        assert_eq!(first["metadata"], "backfill");
    }

    #[tokio::test]
    async fn backfill_data_names_every_synced_column_and_never_extra() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        db::create_workspace(&conn, sample_workspace()).unwrap();

        let queued = queue_backfill(&conn).unwrap();
        assert_eq!(queued, 1);

        let raw: String = conn
            .query_row("SELECT data FROM ps_crud", [], |r| r.get(0))
            .unwrap();
        let entry: serde_json::Value = serde_json::from_str(&raw).unwrap();
        let keys: BTreeSet<String> = entry["data"].as_object().unwrap().keys().cloned().collect();

        let expected: BTreeSet<String> = table_columns("workspaces")
            .into_iter()
            .filter(|c| c != "id" && c != EXTRA_COLUMN)
            .collect();
        assert_eq!(keys, expected);
        assert!(!keys.contains("_extra"), "{keys:?}");
        assert!(!keys.contains("id"), "{keys:?}");
    }

    /// A tombstone left by an app-level soft delete must still be queued — the
    /// server only ever learns a row was deleted through a PUT (or PATCH)
    /// carrying a non-null `deleted_at`, and a device that deleted something
    /// while it had never signed in is the exact case this module exists for.
    #[tokio::test]
    async fn backfill_queues_a_soft_deleted_row_with_its_deleted_at_set() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let ws = db::create_workspace(&conn, sample_workspace()).unwrap();
        let client = db::create_client(&conn, sample_client(&ws.id)).unwrap();
        db::delete_client(&conn, &client.id).unwrap();

        queue_backfill(&conn).unwrap();

        let raw: String = conn
            .query_row(
                "SELECT data FROM ps_crud WHERE json_extract(data, '$.type') = 'clients'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let entry: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(entry["op"], "PUT", "{entry}");
        assert_eq!(entry["id"], client.id, "{entry}");
        let deleted_at = entry["data"]["deleted_at"].as_str();
        assert!(deleted_at.is_some_and(|s| !s.is_empty()), "{entry}");
    }

    #[tokio::test]
    async fn backfill_is_all_or_nothing() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let ws = db::create_workspace(&conn, sample_workspace()).unwrap();
        db::create_client(&conn, sample_client(&ws.id)).unwrap();
        // `saved_views` is a synced table `queue_backfill` reaches after
        // workspaces and clients; dropping it makes its SELECT fail once the
        // earlier tables have already queued rows, so a real bug in the
        // all-or-nothing guarantee would leave those rows behind.
        conn.execute_batch("DROP TABLE saved_views").unwrap();

        let err = queue_backfill(&conn).unwrap_err();
        assert!(err.contains("saved_views"), "{err}");

        let remaining: i64 = conn
            .query_row("SELECT count(*) FROM ps_crud", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining, 0);
    }

    #[tokio::test]
    async fn local_row_count_treats_the_auto_created_default_workspace_as_empty() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        db::create_workspace(&conn, default_style_workspace()).unwrap();

        assert_eq!(local_row_count(&conn).unwrap(), 0);
    }

    #[tokio::test]
    async fn local_row_count_counts_normally_once_a_client_exists_too() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let ws = db::create_workspace(&conn, default_style_workspace()).unwrap();
        db::create_client(&conn, sample_client(&ws.id)).unwrap();

        assert_eq!(local_row_count(&conn).unwrap(), 2);
    }

    #[tokio::test]
    async fn local_row_count_counts_two_workspaces_as_two() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        db::create_workspace(&conn, default_style_workspace()).unwrap();
        db::create_workspace(&conn, sample_workspace()).unwrap();

        assert_eq!(local_row_count(&conn).unwrap(), 2);
    }

    /// Only the lone, *unedited* auto-created default workspace counts as 0.
    /// A rename is an edit — `updated_at` moves past `created_at` — so this
    /// is real data even though it is still the only row.
    #[tokio::test]
    async fn local_row_count_counts_a_renamed_lone_default_workspace_as_one() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let ws = db::create_workspace(&conn, default_style_workspace()).unwrap();
        db::update_workspace(
            &conn,
            Workspace {
                name: "Consulting".into(),
                ..ws.clone()
            },
            ws,
        )
        .unwrap();

        assert_eq!(
            local_row_count(&conn).unwrap(),
            1,
            "a workspace the user renamed is real data, not the untouched default"
        );
    }

    /// The same for the other telling edit: an hourly rate on the lone
    /// default workspace means the user configured it, even though its name
    /// and timestamps still look untouched.
    #[tokio::test]
    async fn local_row_count_counts_a_lone_default_workspace_with_a_rate_as_one() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let mut input = default_style_workspace();
        input.hourly_rate_cents = Some(9_000);
        db::create_workspace(&conn, input).unwrap();

        assert_eq!(
            local_row_count(&conn).unwrap(),
            1,
            "a rate on the lone workspace means the user configured it — real data"
        );
    }
}
