//! Tasks and their tag lists.

use std::collections::HashMap;

use rusqlite::{Connection, Row};

use super::set_clause::SetClause;
use super::{new_id, now_iso, pair_id, with_savepoint};
use crate::models::{NewTask, Task, TaskFilter};

fn map_task(row: &Row) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        title: row.get("title")?,
        estimate_minutes: row.get("estimate_minutes")?,
        billable: row.get::<_, i64>("billable")? != 0,
        done: row.get::<_, i64>("done")? != 0,
        notes: row.get("notes")?,
        // map_task cannot see task_tags (a separate table): callers populate this
        // afterwards, either per-row (get_task) or in bulk (list_tasks).
        tag_ids: Vec::new(),
        sort_order: row.get("sort_order")?,
        hourly_rate_cents: row.get("hourly_rate_cents")?,
        parent_id: row.get("parent_id")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

pub(super) fn task_exists(conn: &Connection, id: &str) -> Result<bool, String> {
    conn.query_row(
        "SELECT 1 FROM tasks WHERE id = ?1 AND deleted_at IS NULL",
        [id],
        |_| Ok(true),
    )
    .or_else(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => Ok(false),
        other => Err(other.to_string()),
    })
}

/// Do these two id lists hold the same ids, in any order?
///
/// Order must not count as a change. `task_tags_for` reads `ORDER BY tag_id`, so
/// a baseline is sorted, but `TagPicker` hands back the order the user's clicks
/// produced — remove a tag and put it back and the same *set* arrives as
/// `[b, a]`. Comparing the `Vec`s directly would run `replace_task_tags` as a
/// no-op diff and bump `updated_at`: a sync upload for an edit nobody made.
fn same_id_set(a: &[String], b: &[String]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut a: Vec<&String> = a.iter().collect();
    let mut b: Vec<&String> = b.iter().collect();
    a.sort();
    b.sort();
    a == b
}

/// Apply the submitted tag list as a difference, not a rewrite. Deleting every
/// row and reinserting is invisible on one device, but once two devices sync it
/// turns a drag-reorder into a delete-and-recreate of every tag on every
/// sibling task — resurrecting tags another device removed.
fn replace_task_tags(conn: &Connection, task_id: &str, tag_ids: &[String]) -> Result<(), String> {
    with_savepoint(conn, "replace_task_tags", || {
        let mut stmt = conn
            .prepare("SELECT tag_id FROM task_tags WHERE task_id = ?1")
            .map_err(|e| e.to_string())?;
        let existing: Vec<String> = stmt
            .query_map([task_id], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        drop(stmt);

        for gone in existing.iter().filter(|t| !tag_ids.contains(t)) {
            conn.execute(
                "DELETE FROM task_tags WHERE task_id = ?1 AND tag_id = ?2",
                rusqlite::params![task_id, gone],
            )
            .map_err(|e| e.to_string())?;
        }
        let mut inserted: Vec<&str> = Vec::new();
        for added in tag_ids.iter().filter(|t| !existing.contains(t)) {
            // A repeated id in one payload (an import, a hand-built call —
            // `TagPicker` cannot produce one) would insert the same derived pair
            // id twice and refuse the whole task save on the primary key.
            if inserted.contains(&added.as_str()) {
                continue;
            }
            inserted.push(added);
            // Not a tag the database holds as deleted: the tag row survives its
            // own soft delete, so the foreign key alone would let a task point
            // at a tag every list has stopped showing. Such a row would sync,
            // and would come back if the tag were ever restored.
            //
            // Phrased as "no tombstone with this id" rather than "a live tag with
            // this id" on purpose: an id with no tag row at all still reaches the
            // INSERT and is still refused by the foreign key, so a bogus id remains
            // an error instead of becoming silence.
            conn.execute(
                "INSERT INTO task_tags (id, task_id, tag_id)
                 SELECT ?1, ?2, ?3
                 WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id = ?3 AND deleted_at IS NOT NULL)",
                rusqlite::params![pair_id(task_id, added), task_id, added],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    })
}

fn task_tags_for(conn: &Connection, task_id: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("SELECT tag_id FROM task_tags WHERE task_id = ?1 ORDER BY tag_id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([task_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

/// task_id -> tag ids, for the whole table. One query beats N per task.
fn task_tag_index(conn: &Connection) -> Result<HashMap<String, Vec<String>>, String> {
    let mut stmt = conn
        .prepare("SELECT task_id, tag_id FROM task_tags")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;
    let mut index: HashMap<String, Vec<String>> = HashMap::new();
    for row in rows {
        let (task_id, tag_id) = row.map_err(|e| e.to_string())?;
        index.entry(task_id).or_default().push(tag_id);
    }
    Ok(index)
}

pub fn list_tasks(conn: &Connection, filter: TaskFilter) -> Result<Vec<Task>, String> {
    let mut sql = String::from("SELECT * FROM tasks WHERE deleted_at IS NULL");
    if filter.project_id.is_some() {
        sql.push_str(" AND project_id = ?1");
    }
    if !filter.include_done {
        sql.push_str(" AND done = 0");
    }
    // `sort_order` alone is not a total order: two devices creating a task offline
    // in the same project both compute MIN(sort_order) - 1 and land on the same
    // number. created_at then id makes the result the same on every device and on
    // every refresh. Interleaved offline reorders are accepted, not solved.
    sql.push_str(" ORDER BY sort_order, created_at, id");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let map = |rows: rusqlite::MappedRows<_>| {
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())
    };
    let mut tasks: Vec<Task> = match filter.project_id {
        Some(pid) => map(stmt.query_map([pid], map_task).map_err(|e| e.to_string())?)?,
        None => map(stmt.query_map([], map_task).map_err(|e| e.to_string())?)?,
    };
    let mut tags_by_task = task_tag_index(conn)?;
    for task in tasks.iter_mut() {
        task.tag_ids = tags_by_task.remove(&task.id).unwrap_or_default();
    }
    Ok(tasks)
}

pub(super) fn get_task(conn: &Connection, id: &str) -> Result<Task, String> {
    let mut task = conn
        .query_row("SELECT * FROM tasks WHERE id = ?1", [id], map_task)
        .map_err(|_| format!("task {id} not found"))?;
    task.tag_ids = task_tags_for(conn, &task.id)?;
    Ok(task)
}

pub fn create_task(conn: &Connection, input: NewTask) -> Result<Task, String> {
    let project_present: bool = conn
        .query_row(
            "SELECT 1 FROM projects WHERE id = ?1 AND deleted_at IS NULL",
            [&input.project_id],
            |_| Ok(true),
        )
        .unwrap_or(false);
    if !project_present {
        return Err(format!("project {} not found", input.project_id));
    }
    // new tasks land on top: a sort_order below every sibling
    let sort_order: i64 = conn
        .query_row(
            "SELECT COALESCE(MIN(sort_order), 1) - 1 FROM tasks WHERE project_id = ?1",
            [&input.project_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    // snapshot the owning project's/client's current effective hourly rate so
    // later rate changes don't retroactively alter this task's earnings.
    // Project rate takes precedence over client rate (same precedence used
    // for billing resolution in `report`).
    // Intentionally NOT frozen: the workspace tier is the coarsest default and is
    // resolved live in report() when neither project nor client has a rate.
    let rate_cents: Option<i64> = conn
        .query_row(
            "SELECT COALESCE(p.hourly_rate_cents, c.hourly_rate_cents) FROM projects p
             LEFT JOIN clients c ON p.client_id = c.id WHERE p.id = ?1",
            [&input.project_id],
            |r| r.get(0),
        )
        .unwrap_or(None);
    let id = new_id();
    let now = now_iso();
    with_savepoint(conn, "create_task", || {
        conn.execute(
            "INSERT INTO tasks (id, project_id, title, estimate_minutes, billable, done, notes, sort_order, hourly_rate_cents, created_at, updated_at, deleted_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8, ?9, ?9, NULL)",
            rusqlite::params![id, input.project_id, input.title, input.estimate_minutes, input.billable as i64, input.notes, sort_order, rate_cents, now],
        )
        .map_err(|e| e.to_string())?;
        replace_task_tags(conn, &id, &input.tag_ids)
    })?;
    get_task(conn, &id)
}

/// Save the fields the caller actually edited. `baseline` is the task as the
/// caller loaded it; anything equal in both is left alone, so a value another
/// device changed in the meantime survives.
///
/// The tag replacement runs in the same SAVEPOINT as the row UPDATE — a wholesale
/// tag swap that fails partway (e.g. a stale tag id) must not leave the task
/// re-tagged with only some of the requested tags.
pub fn update_task(conn: &Connection, t: Task, baseline: Task) -> Result<Task, String> {
    let now = now_iso();
    with_savepoint(conn, "update_task", || {
        let mut set = SetClause::new();
        set.set(
            "project_id",
            t.project_id.clone(),
            baseline.project_id.clone(),
        );
        set.set("parent_id", t.parent_id.clone(), baseline.parent_id.clone());
        set.set("title", t.title.clone(), baseline.title.clone());
        set.set(
            "estimate_minutes",
            t.estimate_minutes,
            baseline.estimate_minutes,
        );
        set.set("billable", t.billable as i64, baseline.billable as i64);
        set.set("done", t.done as i64, baseline.done as i64);
        set.set("notes", t.notes.clone(), baseline.notes.clone());
        set.set("sort_order", t.sort_order, baseline.sort_order);
        set.set(
            "hourly_rate_cents",
            t.hourly_rate_cents,
            baseline.hourly_rate_cents,
        );

        // The tag list is its own table, and `replace_task_tags` already applies
        // it as a difference rather than a rewrite. Skip `replace_task_tags`
        // entirely when the caller did not touch it, so an unchanged save writes
        // nothing there either.
        let tags_changed = !same_id_set(&t.tag_ids, &baseline.tag_ids);

        if !set.is_empty() {
            let changed = set.apply(conn, "tasks", &t.id, &now)?;
            if changed == 0 {
                return Err(format!("task {} not found", t.id));
            }
        } else if tags_changed {
            // No scalar column changed, but the tag list did. `task_tags` carries
            // no timestamp of its own, so without this the task's `updated_at`
            // would stay put and a tag-only edit would leave no timestamp
            // evidence anywhere — undetectable by sync, reporting, or the
            // calendar, all of which read `tasks.updated_at`.
            let changed = conn
                .execute(
                    "UPDATE tasks SET updated_at=?1 WHERE id=?2",
                    rusqlite::params![now, t.id],
                )
                .map_err(|e| e.to_string())?;
            if changed == 0 {
                return Err(format!("task {} not found", t.id));
            }
        } else if !task_exists(conn, &t.id)? {
            // Nothing to write, but a caller saving a task that has since been
            // deleted still deserves the error it would have got.
            return Err(format!("task {} not found", t.id));
        }

        if tags_changed {
            replace_task_tags(conn, &t.id, &t.tag_ids)?;
        }
        Ok(())
    })?;
    get_task(conn, &t.id)
}

/// Persist many task layout writes in ONE transaction. A drag reorder or an
/// ungroup rewrites every sibling row; per-row autocommit UPDATEs each fsync
/// separately, which makes those drags crawl. Each pair is
/// `(edited, as_loaded)`. Callers do not open their own transaction; do not nest.
pub fn update_tasks(conn: &Connection, batch: Vec<(Task, Task)>) -> Result<Vec<Task>, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(batch.len());
    for (next, baseline) in batch {
        out.push(update_task(&tx, next, baseline)?);
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn set_task_done(conn: &Connection, id: &str, done: bool) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE tasks SET done=?2, updated_at=?3 WHERE id=?1",
            rusqlite::params![id, done as i64, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("task {id} not found"));
    }
    Ok(())
}
