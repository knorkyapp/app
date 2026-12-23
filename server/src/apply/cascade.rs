//! Deleting something with descendants, both ways round.
//!
//! - [`after_write`]: when a workspace, client or project goes from live to
//!   soft-deleted, its live descendants are soft-deleted exactly as the
//!   app's own `delete_workspace` and `delete_client` do (and, for a
//!   project, its tasks and their entries), with the same `deleted_at` and
//!   `updated_at`. Each gets a `cascade` log row under the triggering op.
//! - [`after_task_delete`]: a task deleted outright (the app's "delete for
//!   good") takes the rows that still name it — entries, tag assignments,
//!   its issue link, sent by another device before the delete arrived — and
//!   its subtasks move up to where it was. A task with a running entry is
//!   not deleted at all ([`has_running_entry`]).
//! - [`deleted_ancestor`]: a row that arrives under an already-deleted
//!   ancestor — a device that was offline created or moved it there —
//!   arrives deleted; [`after_inherited_delete`] logs that, and takes a
//!   task's live entries with it.
//!
//! All of these only ever see the caller's own rows. Ancestors are read
//! `FOR SHARE`, so an arriving child and a concurrent delete of its parent
//! serialise:
//! either the delete's cascade sees the child, or the child sees the delete.
//! Should the two lock in opposite orders, Postgres aborts one with a
//! deadlock, which fails that request as transient and the client retries.

use serde_json::{json, Value};
use sqlx::{AssertSqlSafe, PgConnection};

use super::validate::{TypedValue, ValidOp};
use super::write::CurrentRow;
use super::OpContext;
use crate::changelog::{self, Entry, Status};

/// `(descendant table, which of its rows belong to the deleted parent $1)`,
/// in the app's own order. `$3` is the user.
const WORKSPACE_DESCENDANTS: [(&str, &str); 5] = [
    (
        "time_entries",
        "task_id IN (SELECT t.id FROM tasks t JOIN projects p ON t.project_id = p.id \
         WHERE p.workspace_id = $1 AND t.user_id = $3 AND p.user_id = $3)",
    ),
    (
        "tasks",
        "project_id IN (SELECT id FROM projects WHERE workspace_id = $1 AND user_id = $3)",
    ),
    ("projects", "workspace_id = $1"),
    ("clients", "workspace_id = $1"),
    ("notes", "workspace_id = $1"),
];

const CLIENT_DESCENDANTS: [(&str, &str); 4] = [
    (
        "time_entries",
        "task_id IN (SELECT t.id FROM tasks t JOIN projects p ON t.project_id = p.id \
         WHERE p.client_id = $1 AND t.user_id = $3 AND p.user_id = $3)",
    ),
    (
        "tasks",
        "project_id IN (SELECT id FROM projects WHERE client_id = $1 AND user_id = $3)",
    ),
    ("projects", "client_id = $1"),
    // In parentheses: `soft_delete` joins this with `AND`.
    (
        "notes",
        "(client_id = $1 OR project_id IN \
         (SELECT id FROM projects WHERE client_id = $1 AND user_id = $3))",
    ),
];

const PROJECT_DESCENDANTS: [(&str, &str); 3] = [
    (
        "time_entries",
        "task_id IN (SELECT id FROM tasks WHERE project_id = $1 AND user_id = $3)",
    ),
    ("tasks", "project_id = $1"),
    ("notes", "project_id = $1"),
];

fn descendants(table: &str) -> &'static [(&'static str, &'static str)] {
    match table {
        "workspaces" => &WORKSPACE_DESCENDANTS,
        "clients" => &CLIENT_DESCENDANTS,
        "projects" => &PROJECT_DESCENDANTS,
        _ => &[],
    }
}

/// `(foreign-key column, parent table)` for each row kind with a parent,
/// nearest parent first.
fn parents(table: &str) -> &'static [(&'static str, &'static str)] {
    match table {
        "clients" => &[("workspace_id", "workspaces")],
        "projects" => &[("client_id", "clients"), ("workspace_id", "workspaces")],
        "tasks" => &[("project_id", "projects")],
        "notes" => &[
            ("project_id", "projects"),
            ("client_id", "clients"),
            ("workspace_id", "workspaces"),
        ],
        "time_entries" | "task_field_values" => &[("task_id", "tasks")],
        _ => &[],
    }
}

/// The parent-key columns of `table`: the columns that decide where a row
/// sits in the tree.
pub fn parent_keys(table: &str) -> impl Iterator<Item = &'static str> {
    parents(table).iter().map(|(column, _)| *column)
}

/// The op that caused a cascade, for its log rows.
pub struct Trigger<'a> {
    pub op_id: i64,
    pub table: &'a str,
    pub id: &'a str,
}

/// Called after a successful write with the row's `deleted_at` before and
/// after it. Cascades only when it went from null to set.
pub async fn after_write(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    trigger: &Trigger<'_>,
    before_deleted_at: Option<&str>,
    after_deleted_at: Option<&str>,
) -> Result<(), sqlx::Error> {
    let (None, Some(deleted_at)) = (before_deleted_at, after_deleted_at) else {
        return Ok(());
    };
    for (table, belongs) in descendants(trigger.table) {
        let ids = soft_delete(conn, ctx.user_id, table, belongs, trigger.id, deleted_at).await?;
        let changed = json!({ "deleted_at": deleted_at, "updated_at": deleted_at });
        log_cascade(conn, ctx, trigger.op_id, table, &ids, &changed).await?;
    }
    Ok(())
}

/// The live entries of a task that rule 4 wrote deleted. A task deleted
/// outright is [`after_task_delete`]'s.
const INHERITED_TASK_DESCENDANTS: [(&str, &str); 1] = [("time_entries", "task_id = $1")];

/// After the server wrote a deleted ancestor's `deleted_at` onto the op's
/// own row (rule 4): logs that beside the op's own log row, and — for a
/// task, which a device may have moved under a deleted project with its
/// hours still attached — soft-deletes that task's live entries too.
pub async fn after_inherited_delete(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    trigger: &Trigger<'_>,
    deleted_at: &str,
) -> Result<(), sqlx::Error> {
    let changed = json!({ "deleted_at": deleted_at });
    let ids = [trigger.id.to_string()];
    log_cascade(conn, ctx, trigger.op_id, trigger.table, &ids, &changed).await?;
    if trigger.table != "tasks" {
        return Ok(());
    }
    let changed = json!({ "deleted_at": deleted_at, "updated_at": deleted_at });
    for (table, belongs) in INHERITED_TASK_DESCENDANTS {
        let ids = soft_delete(conn, ctx.user_id, table, belongs, trigger.id, deleted_at).await?;
        log_cascade(conn, ctx, trigger.op_id, table, &ids, &changed).await?;
    }
    Ok(())
}

/// What still names a task deleted outright, removed with it. Not
/// `agent_work`: the owner's history of what agents did stays, and moves to
/// the task's project ([`agent_work_to_project`]).
const DELETED_TASK_CHILDREN: [&str; 4] = [
    "time_entries",
    "task_tags",
    "task_links",
    "task_field_values",
];

/// Whether a timer still runs on the task: its delete is refused, so the
/// running time is not thrown away (the app refuses the same locally).
pub async fn has_running_entry(
    conn: &mut PgConnection,
    user_id: &str,
    task_id: &str,
) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM time_entries WHERE user_id = $1 AND task_id = $2          AND end_time IS NULL AND deleted_at IS NULL)",
    )
    .bind(user_id)
    .bind(task_id)
    .fetch_one(&mut *conn)
    .await
}

/// After a task was deleted outright: deletes the rows that still name it,
/// moves its subtasks to its own parent and its agents' work to its project,
/// each logged as a cascade under the delete. `task` is the row as it was. Without this, a row another device sent first would name a
/// task that is gone, and every device's foreign keys would refuse the
/// checkpoint holding it.
pub async fn after_task_delete(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    trigger: &Trigger<'_>,
    task: Option<&CurrentRow>,
) -> Result<(), sqlx::Error> {
    let of_task = |column: &str| task.and_then(|row| row.get(column)?.as_str());
    let parent_id = of_task("parent_id");
    agent_work_to_project(conn, ctx, trigger, of_task("project_id")).await?;
    for table in DELETED_TASK_CHILDREN {
        let sql = format!("DELETE FROM {table} WHERE user_id = $1 AND task_id = $2 RETURNING id");
        let ids: Vec<String> = sqlx::query_scalar(AssertSqlSafe(sql))
            .bind(ctx.user_id)
            .bind(trigger.id)
            .fetch_all(&mut *conn)
            .await?;
        log_rows(
            conn,
            ctx,
            trigger.op_id,
            table,
            &ids,
            "DELETE",
            &json!({}),
            None,
        )
        .await?;
    }
    let moved: Vec<String> = sqlx::query_scalar(
        "UPDATE tasks SET parent_id = $3, server_updated_at = now()          WHERE user_id = $1 AND parent_id = $2 RETURNING id",
    )
    .bind(ctx.user_id)
    .bind(trigger.id)
    .bind(parent_id)
    .fetch_all(&mut *conn)
    .await?;
    let changed = json!({ "parent_id": parent_id });
    let previous = json!({ "parent_id": trigger.id });
    log_rows(
        conn,
        ctx,
        trigger.op_id,
        "tasks",
        &moved,
        "PATCH",
        &changed,
        Some(previous),
    )
    .await
}

/// Takes the deleted task's id off its agents' work and names the task's
/// project instead, so the history stays without naming a task that is gone.
async fn agent_work_to_project(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    trigger: &Trigger<'_>,
    project_id: Option<&str>,
) -> Result<(), sqlx::Error> {
    let moved: Vec<String> = sqlx::query_scalar(
        "UPDATE agent_work SET task_id = NULL, project_id = $3, working_until = NULL, \
         server_updated_at = now() WHERE user_id = $1 AND task_id = $2 RETURNING id",
    )
    .bind(ctx.user_id)
    .bind(trigger.id)
    .bind(project_id)
    .fetch_all(&mut *conn)
    .await?;
    let changed = json!({ "task_id": null, "project_id": project_id, "working_until": null });
    let previous = json!({ "task_id": trigger.id });
    log_rows(
        conn,
        ctx,
        trigger.op_id,
        "agent_work",
        &moved,
        "PATCH",
        &changed,
        Some(previous),
    )
    .await
}

async fn soft_delete(
    conn: &mut PgConnection,
    user_id: &str,
    table: &str,
    belongs: &str,
    parent_id: &str,
    deleted_at: &str,
) -> Result<Vec<String>, sqlx::Error> {
    let sql = format!(
        "UPDATE {table} SET deleted_at = $2, updated_at = $2, server_updated_at = now() \
         WHERE user_id = $3 AND deleted_at IS NULL AND {belongs} RETURNING id"
    );
    sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(parent_id)
        .bind(deleted_at)
        .bind(user_id)
        .fetch_all(&mut *conn)
        .await
}

async fn log_cascade(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op_id: i64,
    table: &str,
    ids: &[String],
    changed: &Value,
) -> Result<(), sqlx::Error> {
    let previous = Some(json!({ "deleted_at": null }));
    log_rows(conn, ctx, op_id, table, ids, "PATCH", changed, previous).await
}

#[allow(clippy::too_many_arguments)]
async fn log_rows(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op_id: i64,
    table: &str,
    ids: &[String],
    operation: &str,
    changed: &Value,
    previous: Option<Value>,
) -> Result<(), sqlx::Error> {
    for id in ids {
        let entry = Entry {
            op_id,
            table,
            row_id: id,
            operation,
            status: Status::Cascade,
            changed,
            previous: previous.clone(),
        };
        changelog::record(conn, ctx, &entry).await?;
    }
    Ok(())
}

/// The `deleted_at` of the nearest deleted ancestor of the row `op` writes,
/// following the row's own foreign keys (the op's values, else the stored
/// row's) up through task → project → client → workspace. Only the caller's
/// own rows count; a parent that is not there counts as live here, and is
/// refused afterwards (`parents.rs`).
pub async fn deleted_ancestor(
    conn: &mut PgConnection,
    user_id: &str,
    op: &ValidOp,
    current: Option<&CurrentRow>,
) -> Result<Option<String>, sqlx::Error> {
    let mut pending: Vec<(&str, String)> = parents(op.table)
        .iter()
        .filter_map(|(column, parent)| foreign_key(op, current, column).map(|id| (*parent, id)))
        .collect();
    let mut next = 0;
    while let Some((table, id)) = pending.get(next).cloned() {
        next += 1;
        let Some(row) = lock_shared(conn, user_id, table, &id).await? else {
            continue;
        };
        if let Some(deleted_at) = row.get("deleted_at").and_then(Value::as_str) {
            return Ok(Some(deleted_at.to_string()));
        }
        pending.extend(parents(table).iter().filter_map(|(column, parent)| {
            let id = row.get(*column).and_then(Value::as_str)?;
            Some((*parent, id.to_string()))
        }));
    }
    Ok(None)
}

fn foreign_key(op: &ValidOp, current: Option<&CurrentRow>, column: &str) -> Option<String> {
    match op.values.iter().find(|(name, _)| name == column) {
        Some((_, TypedValue::Text(value))) => value.clone(),
        Some(_) => None,
        None => current?.get(column)?.as_str().map(str::to_string),
    }
}

async fn lock_shared(
    conn: &mut PgConnection,
    user_id: &str,
    table: &str,
    id: &str,
) -> Result<Option<CurrentRow>, sqlx::Error> {
    let sql = format!("SELECT to_jsonb(t) FROM {table} t WHERE id = $1 AND user_id = $2 FOR SHARE");
    let row: Option<Value> = sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(id)
        .bind(user_id)
        .fetch_optional(&mut *conn)
        .await?;
    Ok(row.and_then(|value| match value {
        Value::Object(map) => Some(map),
        _ => None,
    }))
}
