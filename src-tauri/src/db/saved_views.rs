//! Saved report views.

use rusqlite::{Connection, Row};

use super::set_clause::SetClause;
use super::{new_id, now_iso};
use crate::models::{NewSavedView, SavedView};

fn map_saved_view(row: &Row) -> rusqlite::Result<SavedView> {
    Ok(SavedView {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        name: row.get("name")?,
        query_json: row.get("query_json")?,
        group_by: row.get("group_by")?,
        mode: row.get("mode")?,
        sort_order: row.get("sort_order")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

fn get_saved_view(conn: &Connection, id: &str) -> Result<SavedView, String> {
    conn.query_row(
        "SELECT * FROM saved_views WHERE id = ?1",
        [id],
        map_saved_view,
    )
    .map_err(|_| format!("saved view {id} not found"))
}

pub fn list_saved_views(conn: &Connection) -> Result<Vec<SavedView>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT * FROM saved_views WHERE deleted_at IS NULL ORDER BY sort_order, created_at",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], map_saved_view)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn create_saved_view(conn: &Connection, input: NewSavedView) -> Result<SavedView, String> {
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO saved_views (id, workspace_id, name, query_json, group_by, mode, sort_order, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7, NULL)",
        rusqlite::params![id, input.workspace_id, input.name, input.query_json, input.group_by, input.mode, now],
    )
    .map_err(|e| e.to_string())?;
    get_saved_view(conn, &id)
}

/// Save the fields the caller actually edited. `baseline` is the view as the
/// caller loaded it; anything equal in both is left alone, so a value another
/// device changed in the meantime survives an edit to an unrelated field.
/// `workspace_id` is deliberately not one of the columns this writes — a view
/// changing workspace is new capability nothing here asks for.
pub fn update_saved_view(
    conn: &Connection,
    v: SavedView,
    baseline: SavedView,
) -> Result<SavedView, String> {
    let now = now_iso();
    let mut set = SetClause::new();
    set.set("name", v.name.clone(), baseline.name.clone());
    set.set(
        "query_json",
        v.query_json.clone(),
        baseline.query_json.clone(),
    );
    set.set("group_by", v.group_by.clone(), baseline.group_by.clone());
    set.set("mode", v.mode.clone(), baseline.mode.clone());
    set.set("sort_order", v.sort_order, baseline.sort_order);
    if !set.is_empty() {
        let changed = set.apply(conn, "saved_views", &v.id, &now)?;
        if changed == 0 {
            return Err(format!("saved view {} not found", v.id));
        }
    }
    get_saved_view(conn, &v.id)
}

/// Soft delete by stamping `deleted_at`, matching every other entity in this file.
pub fn delete_saved_view(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE saved_views SET deleted_at=?2, updated_at=?2 WHERE deleted_at IS NULL AND id=?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("saved view {id} not found"));
    }
    Ok(())
}
