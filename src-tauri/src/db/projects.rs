//! Projects.

use rusqlite::{Connection, Row};

use super::clients::get_client;
use super::set_clause::SetClause;
use super::{new_id, now_iso};
use crate::models::{NewProject, Project};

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
