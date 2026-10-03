//! A task's link to the issue it was created from.

use rusqlite::{Connection, OptionalExtension, Row};

use super::tasks::create_task;
use super::{now_iso, pair_id};
use crate::models::{NewTask, NewTaskLink, Task, TaskLink};

fn map_task_link(row: &Row) -> rusqlite::Result<TaskLink> {
    Ok(TaskLink {
        task_id: row.get("task_id")?,
        source: row.get("source")?,
        external_id: row.get("external_id")?,
        identifier: row.get("identifier")?,
        url: row.get("url")?,
        linked_at: row.get("linked_at")?,
    })
}

/// Create a task and its issue link in ONE transaction: a failed link must not
/// leave an orphan task behind. The unique index on (source, external_id) is what
/// rejects a second task for the same issue.
pub fn create_task_from_issue(
    conn: &Connection,
    input: NewTask,
    link: NewTaskLink,
) -> Result<Task, String> {
    // `unchecked_transaction` is the same `BEGIN DEFERRED` as `transaction`; it
    // only drops the `&mut` borrow, which a leased pool connection cannot give.
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let task = create_task(&tx, input)?;
    tx.execute(
        "INSERT INTO task_links (id, task_id, source, external_id, identifier, url, linked_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        rusqlite::params![
            pair_id(&task.id, &link.source),
            &task.id,
            &link.source,
            &link.external_id,
            &link.identifier,
            &link.url,
            &now_iso(),
        ],
    )
    .map_err(|e| {
        if e.to_string().contains("UNIQUE") {
            format!("issue {} is already linked to a task", link.identifier)
        } else {
            e.to_string()
        }
    })?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(task)
}

/// Link a task that already exists — the same row `create_task_from_issue`
/// writes, made after the fact. No transaction is needed: it is one statement,
/// and the two unique constraints do the rejecting. The unique index on
/// (task_id, source) refuses a second issue for the task; the unique index on
/// (source, external_id) refuses a second task for the issue.
pub fn link_task(conn: &Connection, task_id: &str, link: NewTaskLink) -> Result<TaskLink, String> {
    let linked_at = now_iso();
    conn.execute(
        "INSERT INTO task_links (id, task_id, source, external_id, identifier, url, linked_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        rusqlite::params![
            pair_id(task_id, &link.source),
            task_id,
            &link.source,
            &link.external_id,
            &link.identifier,
            &link.url,
            &linked_at,
        ],
    )
    .map_err(|e| {
        let message = e.to_string();
        if message.contains("UNIQUE") || message.contains("PRIMARY KEY") {
            format!("issue {} is already linked to a task", link.identifier)
        } else if message.contains("FOREIGN KEY") {
            format!("task {task_id} not found")
        } else {
            message
        }
    })?;
    Ok(TaskLink {
        task_id: task_id.to_string(),
        source: link.source,
        external_id: link.external_id,
        identifier: link.identifier,
        url: link.url,
        linked_at,
    })
}

pub fn get_task_link(conn: &Connection, task_id: &str) -> Result<Option<TaskLink>, String> {
    conn.query_row(
        "SELECT * FROM task_links WHERE task_id = ?1",
        [task_id],
        map_task_link,
    )
    .optional()
    .map_err(|e| e.to_string())
}

pub fn get_task_link_by_external(
    conn: &Connection,
    source: &str,
    external_id: &str,
) -> Result<Option<TaskLink>, String> {
    conn.query_row(
        "SELECT * FROM task_links WHERE source = ?1 AND external_id = ?2",
        [source, external_id],
        map_task_link,
    )
    .optional()
    .map_err(|e| e.to_string())
}

pub fn list_task_links(conn: &Connection) -> Result<Vec<TaskLink>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM task_links")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], map_task_link)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}
