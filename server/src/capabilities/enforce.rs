//! An account's limits, enforced on one op inside `apply_op`, right after
//! the parent check. Two refusals, both [`NEEDS_PAID_PLAN`]:
//!
//! 1. **Past a limit.** A workspace, client, project or task that comes
//!    alive (is created, or undeleted) while the account already holds its
//!    limit of them. A client's default project never counts.
//! 2. **Read-only.** A change to a row that sits, before or after the op,
//!    under a workspace, client or project outside the editable set
//!    (`editable`). Tidying up stays possible: a DELETE, a PATCH of only
//!    `deleted_at`/`archived`, and stopping or banking a running timer;
//!    never a restore, which brings the row back to life.
//!    Nor may an alive workspace, client or project get another
//!    `created_at`: its age decides the editable set.

use std::cmp::Ordering;

use serde_json::{Map, Value};
use sqlx::PgConnection;

use super::editable::{editable_set, is_default_project};
use super::scope::{load_tree, scope, text, Scope};
use super::{Capabilities, Limits};
use crate::apply::rules;
use crate::apply::validate::{OpKind, TypedValue, ValidOp};
use crate::apply::write::CurrentRow;
use crate::apply::OpContext;

/// Why an op past the account's limits is refused.
pub const NEEDS_PAID_PLAN: &str = "needs a paid plan";

/// The tables whose rows sit under a workspace, client or project.
const LIMITED_TABLES: [&str; 10] = [
    "workspaces",
    "clients",
    "projects",
    "tasks",
    "time_entries",
    "task_links",
    "task_tags",
    "task_field_values",
    "client_goals",
    "invoice_exports",
];

/// The tables whose rows' age decides the editable set.
const AGED_TABLES: [&str; 3] = ["workspaces", "clients", "projects"];

/// A PATCH naming only these tidies a row up and is never read-only.
const TIDY_COLUMNS: [&str; 4] = ["deleted_at", "archived", "in_daily_total", "updated_at"];

/// A PATCH naming only these on a running entry stops, banks or claims it.
/// A note may come with the stop, as the assistant's `stop_timer` sends it.
const STOP_COLUMNS: [&str; 6] = [
    "end_time",
    "duration_ms",
    "heartbeat_at",
    "owner_device_id",
    "note",
    "updated_at",
];

/// Takes the account's lock when it has limits, held to the end of the
/// transaction; an unlimited account takes none. Every write path calls
/// this right after `BEGIN`, before any row lock, so two writes of one
/// limited account run one after the other instead of deadlocking on rows
/// and the count.
pub async fn lock_account(
    conn: &mut PgConnection,
    user_id: &str,
    capabilities: &Capabilities,
) -> Result<(), sqlx::Error> {
    if capabilities.limits.is_unlimited() {
        return Ok(());
    }
    take_lock(conn, user_id).await
}

/// Takes the account's lock whatever its limits, held to the end of the
/// transaction. For an upload that writes notes: whether two texts conflict
/// is only safe to decide for one writer at a time.
pub async fn take_lock(conn: &mut PgConnection, user_id: &str) -> Result<(), sqlx::Error> {
    sqlx::query_scalar!(
        r#"SELECT 1 AS "locked!" FROM pg_advisory_xact_lock(hashtextextended($1, 0))"#,
        user_id
    )
    .fetch_one(conn)
    .await?;
    Ok(())
}

/// [`NEEDS_PAID_PLAN`] when `op` would go past `ctx`'s limits; `None`
/// otherwise, and always for an unlimited account.
pub async fn plan_refusal(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op: &ValidOp,
    current: Option<&CurrentRow>,
) -> Result<Option<&'static str>, sqlx::Error> {
    let limits = &ctx.capabilities.limits;
    if limits.is_unlimited() || !LIMITED_TABLES.contains(&op.table) {
        return Ok(None);
    }
    // A PATCH of a row the caller does not have writes nothing.
    if op.kind == OpKind::Patch && current.is_none() {
        return Ok(None);
    }
    let after = place_after(op, current);
    let comes_alive = comes_alive(op, current);
    if comes_alive && at_limit(conn, ctx.user_id, limits, op, &after).await? {
        return Ok(Some(NEEDS_PAID_PLAN));
    }
    if rewrites_age(op, current, &after) {
        return Ok(Some(NEEDS_PAID_PLAN));
    }
    if !comes_alive && is_exempt(op, current) {
        return Ok(None);
    }

    let existed_alive = current.is_some_and(is_alive);
    let before = match current {
        Some(row) => scope(conn, ctx.user_id, op, row, existed_alive).await?,
        None => Scope::default(),
    };
    let after = scope(conn, ctx.user_id, op, &after, existed_alive).await?;
    if before.is_empty() && after.is_empty() {
        return Ok(None);
    }
    let tree = load_tree(conn, ctx.user_id).await?;
    let set = editable_set(limits, &tree);
    if before.within(&set, &tree) && after.within(&set, &tree) {
        Ok(None)
    } else {
        Ok(Some(NEEDS_PAID_PLAN))
    }
}

/// Whether the row is absent or soft-deleted before `op` and alive after.
fn comes_alive(op: &ValidOp, current: Option<&CurrentRow>) -> bool {
    !current.is_some_and(is_alive)
        && op.kind != OpKind::Delete
        && rules::deleted_at_after(op, current).is_none()
}

/// Whether `op` gives an alive workspace, client or project (not a default
/// project) another `created_at`, compared as instants: rewriting it would
/// move another row into the editable set.
fn rewrites_age(op: &ValidOp, current: Option<&CurrentRow>, after: &CurrentRow) -> bool {
    let Some(row) = current.filter(|row| is_alive(row)) else {
        return false;
    };
    if !AGED_TABLES.contains(&op.table) || is_default_project(&op.id, text(after, "client_id")) {
        return false;
    }
    let sent = op.values.iter().find_map(|(column, value)| match value {
        TypedValue::Text(Some(text)) if column == "created_at" => Some(text.as_str()),
        _ => None,
    });
    match (sent, text(row, "created_at")) {
        (Some(sent), Some(stored)) => rules::compare_timestamps(sent, stored) != Ordering::Equal,
        _ => false,
    }
}

fn is_alive(row: &CurrentRow) -> bool {
    row.get("deleted_at").is_none_or(Value::is_null)
}

/// Whether the account already holds its limit of `op`'s table, other than
/// `op`'s own row, under the account's lock, so two writes cannot both
/// count the last free place.
async fn at_limit(
    conn: &mut PgConnection,
    user_id: &str,
    limits: &Limits,
    op: &ValidOp,
    after: &CurrentRow,
) -> Result<bool, sqlx::Error> {
    let limit = match op.table {
        "workspaces" => limits.workspaces,
        "clients" => limits.clients,
        "projects" if !is_default_project(&op.id, text(after, "client_id")) => limits.projects,
        "tasks" => limits.tasks,
        _ => None,
    };
    let Some(limit) = limit else {
        return Ok(false);
    };
    // Taken already by [`lock_account`] on every write path; taking it
    // again is free, and keeps the count safe for any other caller.
    take_lock(conn, user_id).await?;
    let alive = count_alive(conn, user_id, op.table, &op.id).await?;
    Ok(alive >= i64::from(limit))
}

/// The user's rows in `table` that are not soft-deleted, other than `id`;
/// for projects, other than default projects too.
async fn count_alive(
    conn: &mut PgConnection,
    user_id: &str,
    table: &str,
    id: &str,
) -> Result<i64, sqlx::Error> {
    let conn = &mut *conn;
    match table {
        "workspaces" => {
            sqlx::query_scalar!(
                r#"SELECT count(*) AS "n!" FROM workspaces
               WHERE user_id = $1 AND deleted_at IS NULL AND id <> $2"#,
                user_id,
                id
            )
            .fetch_one(conn)
            .await
        }
        "clients" => {
            sqlx::query_scalar!(
                r#"SELECT count(*) AS "n!" FROM clients
               WHERE user_id = $1 AND deleted_at IS NULL AND id <> $2"#,
                user_id,
                id
            )
            .fetch_one(conn)
            .await
        }
        "projects" => {
            sqlx::query_scalar!(
                r#"SELECT count(*) AS "n!" FROM projects
               WHERE user_id = $1 AND deleted_at IS NULL AND id <> $2
                 AND (client_id IS NULL OR client_id = '' OR id <> client_id || ':no-project')"#,
                user_id,
                id
            )
            .fetch_one(conn)
            .await
        }
        "tasks" => {
            sqlx::query_scalar!(
                r#"SELECT count(*) AS "n!" FROM tasks
               WHERE user_id = $1 AND deleted_at IS NULL AND id <> $2"#,
                user_id,
                id
            )
            .fetch_one(conn)
            .await
        }
        _ => Ok(0),
    }
}

/// Ops that skip the read-only check: a DELETE, a PUT of a new row that is
/// stored deleted (created and deleted while offline), a PATCH that only
/// tidies the row up, and a PATCH that only stops or banks a running entry.
fn is_exempt(op: &ValidOp, current: Option<&CurrentRow>) -> bool {
    let names_only = |allowed: &[&str]| {
        op.values
            .iter()
            .all(|(column, _)| allowed.contains(&column.as_str()))
    };
    let running = current.is_some_and(|row| row.get("end_time").is_none_or(Value::is_null));
    match op.kind {
        OpKind::Delete => true,
        OpKind::Put => current.is_none() && rules::deleted_at_after(op, current).is_some(),
        OpKind::Patch => {
            names_only(&TIDY_COLUMNS)
                || (op.table == "time_entries" && running && names_only(&STOP_COLUMNS))
        }
    }
}

/// The row as it will be: `current` with `op`'s values on top.
fn place_after(op: &ValidOp, current: Option<&CurrentRow>) -> CurrentRow {
    let base = current.cloned().unwrap_or_default();
    op.values
        .iter()
        .fold(base, |mut row: Map<String, Value>, (column, value)| {
            row.insert(column.clone(), json_value(value));
            row
        })
}

fn json_value(value: &TypedValue) -> Value {
    match value {
        TypedValue::Text(text) => text.clone().map_or(Value::Null, Value::String),
        TypedValue::Integer(n) => n.map_or(Value::Null, Value::from),
        TypedValue::Real(n) => n.map_or(Value::Null, Value::from),
    }
}
