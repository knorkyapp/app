//! The database's tests, one file per topic. Shared fixtures live here: an
//! in-memory database, and the rows most tests need under them.

mod client_goals;
mod clients;
mod entries;
mod invoice_exports;
mod open;
mod projects;
mod reset;
mod saved_views;
mod schema;
mod search;
mod set_clause;
mod tags;
mod task_links;
mod tasks;
mod workspaces;

use super::*;

use rusqlite::Connection;

// Helpers private to one topic file, `pub(super)` so these tests reach them.
use super::entries::get_entry;
use super::relocate::{after_open_refused, sidecar};
use super::schema::{ensure_client_lexware_columns, ensure_saved_view_mode_column};
use super::set_clause::SetClause;
use super::tasks::get_task;
use super::workspaces::get_workspace;
use crate::models::*;

fn mem() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    init(&conn).unwrap();
    conn
}

/// Soft-delete a row the way the cascades do. There is no `delete_task`.
fn tombstone(conn: &Connection, table: &str, id: &str) {
    conn.execute(
        &format!("UPDATE {table} SET deleted_at='2026-01-01T00:00:00.000Z' WHERE id=?1"),
        [id],
    )
    .unwrap();
}

fn updated_at_of(conn: &Connection, table: &str, id: &str) -> String {
    conn.query_row(
        &format!("SELECT updated_at FROM {table} WHERE id=?1"),
        [id],
        |r| r.get(0),
    )
    .unwrap()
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

/// Create a workspace in `conn` and return its id, for tests that need a
/// valid `workspace_id` FK to attach clients/projects to.
fn make_workspace(conn: &Connection) -> String {
    create_workspace(conn, sample_workspace()).unwrap().id
}

/// Same fixture as `sample_workspace`, under the name the tag/saved-view
/// round-trip tests use — they need the full `Workspace` back, not just its id.
fn new_workspace_fixture() -> NewWorkspace {
    sample_workspace()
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

/// What a save actually receives: a `Client`, because there is no
/// `ClientUpdate` type in Rust — `db::update_client` takes `models::Client`
/// directly. Named so a test reads as "the form sends back what it loaded"
/// rather than an unexplained `.clone()`.
fn client_update_from(c: &Client) -> Client {
    c.clone()
}

fn make_project(conn: &Connection, workspace_id: &str) -> Project {
    let client = create_client(conn, sample_client(workspace_id)).unwrap();
    create_project(
        conn,
        NewProject {
            workspace_id: workspace_id.to_string(),
            client_id: Some(client.id),
            name: "Website".into(),
            color: "#00ff00".into(),
            hourly_rate_cents: None,
        },
    )
    .unwrap()
}

fn project_with_task(c: &Connection) -> (String, String) {
    let ws = make_workspace(c);
    let p = create_project(
        c,
        NewProject {
            workspace_id: ws,
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: None,
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    let t = create_task(
        c,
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
    (p.id, t.id)
}

/// Client -> project -> task under `ws`, for tests that need a real task to
/// attach tags to. Mirrors the seeding `report_uses_effective_rate_project_over_client` uses.
fn seed_task(conn: &Connection, ws: &Workspace) -> Task {
    let client = create_client(conn, sample_client(&ws.id)).unwrap();
    let project = create_project(
        conn,
        NewProject {
            workspace_id: ws.id.clone(),
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: Some(client.id),
            hourly_rate_cents: Some(9000),
        },
    )
    .unwrap();
    create_task(
        conn,
        NewTask {
            project_id: project.id,
            title: "Build".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap()
}

/// `models::NewTask` has exactly these six fields. There is no `parent_id`
/// — `update_task` sets that later — and no `hourly_rate_cents`, because
/// `create_task` snapshots the rate from the project or its client. Do not
/// add either one to `NewTask` to make a fixture compile.
fn new_task_fixture(project_id: &str, title: &str) -> NewTask {
    NewTask {
        project_id: project_id.to_string(),
        title: title.to_string(),
        estimate_minutes: None,
        billable: true,
        notes: String::new(),
        tag_ids: vec![],
    }
}

/// The same client -> project -> task walk as `seed_task` just above, from
/// a workspace **id** rather than a `&Workspace`. Change one and change the
/// other.
fn make_task(conn: &Connection, workspace_id: &str) -> Task {
    let project = make_project(conn, workspace_id);
    create_task(conn, new_task_fixture(&project.id, "Write the spec")).unwrap()
}
