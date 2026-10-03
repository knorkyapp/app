//! Tags.

use rusqlite::{Connection, Row};

use super::set_clause::SetClause;
use super::{new_id, now_iso, with_savepoint};
use crate::models::{NewTag, Tag};

fn map_tag(row: &Row) -> rusqlite::Result<Tag> {
    Ok(Tag {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        name: row.get("name")?,
        color: row.get("color")?,
        archived: row.get::<_, i64>("archived")? != 0,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

fn get_tag(conn: &Connection, id: &str) -> Result<Tag, String> {
    // `deleted_at IS NULL` because deleting a tag is a soft delete: without it,
    // `update_tag` would happily write to a tag every list has stopped showing.
    conn.query_row(
        "SELECT * FROM tags WHERE id = ?1 AND deleted_at IS NULL",
        [id],
        map_tag,
    )
    .map_err(|_| format!("tag {id} not found"))
}

pub fn list_tags(conn: &Connection) -> Result<Vec<Tag>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM tags WHERE deleted_at IS NULL AND archived = 0 ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_tag).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn list_all_tags(conn: &Connection) -> Result<Vec<Tag>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM tags WHERE deleted_at IS NULL ORDER BY archived, name")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_tag).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn create_tag(conn: &Connection, input: NewTag) -> Result<Tag, String> {
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO tags (id, workspace_id, name, color, archived, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5, NULL)",
        rusqlite::params![id, input.workspace_id, input.name, input.color, now],
    )
    .map_err(|e| e.to_string())?;
    get_tag(conn, &id)
}

/// A tag that has been soft-deleted is not there to be renamed, in either
/// direction: without this check, `SetClause::apply`'s plain `WHERE id=?`
/// would happily write to a tombstoned row (it has no `deleted_at IS NULL`
/// clause of its own), bumping `updated_at` before the caller is ever told the
/// tag does not exist — a change "the later arrival wins" would carry. Checked
/// up front, like `task_exists` in `update_task`, rather than folded into the
/// `UPDATE`'s `WHERE`, because `SetClause::apply` builds one `WHERE id=?` for
/// every table it writes and has no room for a second, table-specific clause.
fn tag_exists(conn: &Connection, id: &str) -> Result<bool, String> {
    conn.query_row(
        "SELECT 1 FROM tags WHERE id = ?1 AND deleted_at IS NULL",
        [id],
        |_| Ok(true),
    )
    .or_else(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => Ok(false),
        other => Err(other.to_string()),
    })
}

/// Save the fields the caller actually edited. `baseline` is the tag as the
/// caller loaded it; anything equal in both is left alone, so a value another
/// device changed in the meantime survives an edit to an unrelated field.
pub fn update_tag(conn: &Connection, t: Tag, baseline: Tag) -> Result<Tag, String> {
    if !tag_exists(conn, &t.id)? {
        return Err(format!("tag {} not found", t.id));
    }
    let now = now_iso();
    let mut set = SetClause::new();
    set.set("name", t.name.clone(), baseline.name.clone());
    set.set("color", t.color.clone(), baseline.color.clone());
    set.set("archived", t.archived as i64, baseline.archived as i64);
    if !set.is_empty() {
        let changed = set.apply(conn, "tags", &t.id, &now)?;
        if changed == 0 {
            return Err(format!("tag {} not found", t.id));
        }
    }
    get_tag(conn, &t.id)
}

/// Same filter, and for the same reason, as `update_tag` — without it archiving a
/// deleted tag would return `Ok(())` and modify it silently.
pub fn archive_tag(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE tags SET archived=1, updated_at=?2 WHERE id=?1 AND deleted_at IS NULL",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("tag {id} not found"));
    }
    Ok(())
}

/// Soft delete, like every other entity. The `task_tags` rows must be removed
/// explicitly: the foreign key's `ON DELETE CASCADE` never fires, because the
/// tag row stays. Both statements go in one savepoint so a task
/// can never be left pointing at a tag the lists no longer show.
pub fn delete_tag(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    with_savepoint(conn, "delete_tag", || {
        let changed = conn
            .execute(
                "UPDATE tags SET deleted_at=?2, updated_at=?2 WHERE id=?1 AND deleted_at IS NULL",
                rusqlite::params![id, now],
            )
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err(format!("tag {id} not found"));
        }
        conn.execute("DELETE FROM task_tags WHERE tag_id = ?1", [id])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}
