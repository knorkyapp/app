//! Test-only rows. The app's reads and writes live in the frontend
//! (`src/storage/sql/`); Rust tests that need data in the database — sync,
//! the resets, the schema — put it there with plain INSERTs instead.
//!
//! `insert` fills every NOT NULL column a table has no default for, so a test
//! names only the columns it cares about.

use rusqlite::types::Value;
use rusqlite::Connection;

use crate::db::now_iso;

/// A column value for [`insert`].
pub fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

/// A row in `table`, with `cols` over the defaults below. Returns its id.
pub fn insert(conn: &Connection, table: &str, cols: &[(&str, Value)]) -> String {
    let now = now_iso();
    let mut row: Vec<(&str, Value)> = vec![("id", text(&uuid::Uuid::new_v4().to_string()))];
    let stamped = !matches!(table, "task_tags" | "task_links");
    if stamped {
        row.push(("created_at", text(&now)));
        row.push(("updated_at", text(&now)));
    }
    let defaults: &[(&str, Value)] = match table {
        "workspaces" => &[
            ("name", text_static("WS")),
            ("color", text_static("#123456")),
        ],
        "clients" => &[
            ("name", text_static("Acme")),
            ("color", text_static("#ff0000")),
        ],
        "client_goals" => &[("label", text_static("")), ("minutes", Value::Integer(60))],
        "projects" => &[
            ("name", text_static("Website")),
            ("color", text_static("#00ff00")),
        ],
        "tasks" => &[("title", text_static("Ship it"))],
        "time_entries" => &[
            ("start_time", text_static("2026-01-01T09:00:00.000Z")),
            ("end_time", text_static("2026-01-01T10:00:00.000Z")),
            ("duration_ms", Value::Integer(3_600_000)),
        ],
        "tags" => &[
            ("name", text_static("urgent")),
            ("color", text_static("#111111")),
        ],
        "task_fields" => &[
            ("label", text_static("Ticket")),
            ("type", text_static("text")),
        ],
        "task_field_values" => &[("value", text_static("\"ABC-1\""))],
        "saved_views" => &[
            ("name", text_static("View")),
            ("query_json", text_static("{}")),
            ("group_by", text_static("client")),
            ("mode", text_static("overview")),
        ],
        "invoice_exports" => &[
            ("month", text_static("2026-01")),
            ("provider", text_static("lexware")),
            ("external_id", text_static("inv-1")),
            ("total_cents", Value::Integer(12_000)),
            ("currency", text_static("EUR")),
        ],
        "task_links" => &[
            ("source", text_static("github")),
            ("external_id", text_static("42")),
            ("identifier", text_static("#42")),
            ("url", text_static("https://example.invalid/42")),
        ],
        "breaks" => &[
            ("start_time", text_static("2026-01-01T12:00:00.000Z")),
            ("end_time", text_static("2026-01-01T12:30:00.000Z")),
        ],
        "agent_work" => &[
            ("agent", text_static("claude-code")),
            ("session_id", text_static("s1")),
            ("day", text_static("2026-01-05")),
            ("started_at", text_static("2026-01-05T09:00:00.000Z")),
            ("last_at", text_static("2026-01-05T09:30:00.000Z")),
        ],
        "working_days" => &[
            ("day", text_static("2026-01-05")),
            ("working", Value::Integer(0)),
        ],
        "account_settings" => &[
            ("name", text_static("breaks_enabled")),
            ("value", text_static("true")),
        ],
        "dashboard_widgets" => &[
            ("title", text_static("Hours this week")),
            ("spec", text_static("{}")),
            ("layout", text_static("{\"x\":0,\"y\":0,\"w\":4,\"h\":2}")),
            ("catalog_version", Value::Integer(1)),
        ],
        "notes" => &[
            ("type", text_static("normal")),
            ("title", text_static("Call")),
            ("body", text_static("Agreed")),
            ("body_rev", text_static("r1")),
            ("note_date", text_static("2026-01-05")),
        ],
        _ => &[],
    };
    for (col, value) in defaults {
        row.push((col, value.clone()));
    }
    if table == "task_links" {
        row.push(("linked_at", text(&now)));
    }
    for (col, value) in cols {
        match row.iter_mut().find(|(c, _)| c == col) {
            Some(slot) => slot.1 = value.clone(),
            None => row.push((col, value.clone())),
        }
    }
    let names: Vec<&str> = row.iter().map(|(c, _)| *c).collect();
    let marks = vec!["?"; row.len()].join(", ");
    conn.execute(
        &format!(
            "INSERT INTO {table} ({}) VALUES ({marks})",
            names.join(", ")
        ),
        rusqlite::params_from_iter(row.iter().map(|(_, v)| v)),
    )
    .unwrap_or_else(|e| panic!("insert into {table}: {e}"));
    match row.iter().find(|(c, _)| *c == "id") {
        Some((_, Value::Text(id))) => id.clone(),
        _ => unreachable!("every row has a text id"),
    }
}

fn text_static(s: &'static str) -> Value {
    Value::Text(s.to_string())
}

pub fn workspace(conn: &Connection) -> String {
    insert(conn, "workspaces", &[])
}

pub fn client(conn: &Connection, workspace_id: &str) -> String {
    insert(conn, "clients", &[("workspace_id", text(workspace_id))])
}

pub fn project(conn: &Connection, workspace_id: &str, client_id: Option<&str>) -> String {
    let client = client_id.map_or(Value::Null, text);
    insert(
        conn,
        "projects",
        &[("workspace_id", text(workspace_id)), ("client_id", client)],
    )
}

pub fn task(conn: &Connection, project_id: &str) -> String {
    insert(conn, "tasks", &[("project_id", text(project_id))])
}

/// A finished entry on `task_id`.
pub fn entry(conn: &Connection, task_id: &str) -> String {
    insert(conn, "time_entries", &[("task_id", text(task_id))])
}

/// Workspace -> client -> project -> task. Returns the task's id.
pub fn task_tree(conn: &Connection) -> String {
    let ws = workspace(conn);
    let client = client(conn, &ws);
    let project = project(conn, &ws, Some(&client));
    task(conn, &project)
}

/// Set `cols` on one row and move its `updated_at` on, as an edit does —
/// unless `cols` sets `updated_at` itself.
pub fn update(conn: &Connection, table: &str, id: &str, cols: &[(&str, Value)]) {
    let mut sets: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
    let mut values: Vec<Value> = cols.iter().map(|(_, v)| v.clone()).collect();
    if !cols.iter().any(|(c, _)| *c == "updated_at") {
        sets.push("updated_at = ?".into());
        values.push(text(&now_iso()));
    }
    values.push(text(id));
    let changed = conn
        .execute(
            &format!("UPDATE {table} SET {} WHERE id = ?", sets.join(", ")),
            rusqlite::params_from_iter(values),
        )
        .unwrap_or_else(|e| panic!("update {table}: {e}"));
    assert_eq!(changed, 1, "no {table} row {id}");
}
