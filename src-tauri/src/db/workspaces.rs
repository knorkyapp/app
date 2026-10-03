//! Workspaces: the top of the hierarchy every other row hangs off.

use rusqlite::{Connection, Row};

use super::set_clause::SetClause;
use super::{new_id, now_iso};
use crate::models::{NewWorkspace, Workspace};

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

pub(super) fn get_workspace(conn: &Connection, id: &str) -> Result<Workspace, String> {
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
