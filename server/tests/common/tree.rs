//! A small workspace → client → project → task → entry tree for the
//! cascade and deleted-ancestor tests, built through the upload endpoint.

use serde_json::{json, Value};

use super::upload::{applied, new_id, patch, put, Device, Harness};

pub const CREATED: &str = "2026-09-01T10:00:00.000Z";
pub const DELETED_AT: &str = "2026-09-05T12:00:00.000Z";

pub fn workspace_put(op_id: i64, id: &str) -> Value {
    put(
        op_id,
        "workspaces",
        id,
        json!({
            "name": "Work", "color": "#000", "created_at": CREATED, "updated_at": CREATED, "deleted_at": null
        }),
    )
}

pub fn client_put(op_id: i64, id: &str, workspace: &str) -> Value {
    put(
        op_id,
        "clients",
        id,
        json!({
            "workspace_id": workspace, "name": "Client", "color": "#111",
            "created_at": CREATED, "updated_at": CREATED, "deleted_at": null
        }),
    )
}

pub fn project_put(op_id: i64, id: &str, workspace: &str, client: Option<&str>) -> Value {
    put(
        op_id,
        "projects",
        id,
        json!({
            "workspace_id": workspace, "client_id": client, "name": "Project", "color": "#222",
            "created_at": CREATED, "updated_at": CREATED, "deleted_at": null
        }),
    )
}

pub fn task_put(op_id: i64, id: &str, project: &str) -> Value {
    put(
        op_id,
        "tasks",
        id,
        json!({
            "project_id": project, "title": "Task", "created_at": CREATED, "updated_at": CREATED, "deleted_at": null
        }),
    )
}

pub fn entry_put(op_id: i64, id: &str, task: &str) -> Value {
    put(
        op_id,
        "time_entries",
        id,
        json!({
            "task_id": task, "start_time": CREATED, "end_time": "2026-09-01T11:00:00.000Z",
            "duration_ms": 3600000, "created_at": CREATED, "updated_at": CREATED, "deleted_at": null
        }),
    )
}

/// A note of the workspace, held by a client, by a project, or by neither.
pub fn note_put(
    op_id: i64,
    id: &str,
    workspace: &str,
    client: Option<&str>,
    project: Option<&str>,
) -> Value {
    put(
        op_id,
        "notes",
        id,
        json!({
            "workspace_id": workspace, "client_id": client, "project_id": project,
            "type": "normal", "title": "Note", "body": "Body", "body_rev": "r1",
            "note_date": "2026-09-01", "created_at": CREATED, "updated_at": CREATED,
            "deleted_at": null
        }),
    )
}

pub fn soft_delete(op_id: i64, table: &str, id: &str) -> Value {
    patch(
        op_id,
        table,
        id,
        json!({ "deleted_at": DELETED_AT, "updated_at": DELETED_AT }),
    )
}

/// One client's branch: client → project → task → entry.
pub struct Branch {
    pub client: String,
    pub project: String,
    pub task: String,
    pub entry: String,
}

impl Branch {
    pub fn new() -> Branch {
        Branch {
            client: new_id("client"),
            project: new_id("project"),
            task: new_id("task"),
            entry: new_id("entry"),
        }
    }

    pub fn ops(&self, first_op: i64, workspace: &str) -> Vec<Value> {
        vec![
            client_put(first_op, &self.client, workspace),
            project_put(first_op + 1, &self.project, workspace, Some(&self.client)),
            task_put(first_op + 2, &self.task, &self.project),
            entry_put(first_op + 3, &self.entry, &self.task),
        ]
    }

    pub fn rows(&self) -> [(&'static str, &str); 3] {
        [
            ("projects", &self.project),
            ("tasks", &self.task),
            ("time_entries", &self.entry),
        ]
    }
}

pub async fn seed(h: &Harness, device: &Device, workspace: &str, branches: &[&Branch]) {
    let mut ops = vec![workspace_put(1, workspace)];
    for (n, branch) in branches.iter().enumerate() {
        ops.extend(branch.ops(10 + 10 * n as i64, workspace));
    }
    let results = h.upload_ok(device, Value::Array(ops)).await;
    assert!(
        results.iter().all(|r| r == &applied()),
        "seeding failed: {results:?}"
    );
}

pub async fn assert_deleted(h: &Harness, table: &str, id: &str, deleted_at: &str) {
    let row = h
        .row(table, id)
        .await
        .unwrap_or_else(|| panic!("{table} {id} exists"));
    assert_eq!(row["deleted_at"], deleted_at, "{table} {id}");
    assert_eq!(row["updated_at"], deleted_at, "{table} {id}");
}

pub async fn assert_alive(h: &Harness, table: &str, id: &str) {
    let row = h
        .row(table, id)
        .await
        .unwrap_or_else(|| panic!("{table} {id} exists"));
    assert_eq!(row["deleted_at"], Value::Null, "{table} {id} stays alive");
}
