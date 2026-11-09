//! A to-do task holds no time, and a task's type never changes.
//!
//! Every write passes through `apply_op`, so this is the backstop for all of
//! them (sync uploads, MCP, REST, break resume). Time may not be put on a
//! task that does not track time: a time entry PUT, or a PATCH that moves an
//! entry (`task_id`), is refused. A PATCH without `task_id` (a stop, banking,
//! a note) is never refused, so an entry an old app left running on a to-do
//! can still be stopped; a DELETE never is. A task's `task_type` is fixed
//! after creation. A task this user does not have is left to `parents`.

use serde_json::Value;
use sqlx::PgConnection;

use super::validate::{OpKind, TypedValue, ValidOp};
use super::write::CurrentRow;
use crate::task_types::{tracks_time, HOLDS_NO_TIME, TYPE_FIXED};

/// Why the op is refused (`409`), or `None`.
pub async fn refusal(
    conn: &mut PgConnection,
    user_id: &str,
    op: &ValidOp,
    current: Option<&CurrentRow>,
) -> Result<Option<&'static str>, sqlx::Error> {
    if op.kind == OpKind::Delete {
        return Ok(None);
    }
    match op.table {
        "time_entries" => time_refusal(conn, user_id, op).await,
        "tasks" => Ok(type_refusal(op, current)),
        _ => Ok(None),
    }
}

async fn time_refusal(
    conn: &mut PgConnection,
    user_id: &str,
    op: &ValidOp,
) -> Result<Option<&'static str>, sqlx::Error> {
    let Some(task_id) = named_text(op, "task_id") else {
        return Ok(None);
    };
    let task_type: Option<String> =
        sqlx::query_scalar("SELECT task_type FROM tasks WHERE id = $1 AND user_id = $2")
            .bind(task_id)
            .bind(user_id)
            .fetch_optional(&mut *conn)
            .await?;
    Ok(match task_type {
        Some(kind) if !tracks_time(&kind) => Some(HOLDS_NO_TIME),
        _ => None,
    })
}

fn type_refusal(op: &ValidOp, current: Option<&CurrentRow>) -> Option<&'static str> {
    let wanted = named_text(op, "task_type")?;
    let existing = current?.get("task_type").and_then(Value::as_str)?;
    (wanted != existing).then_some(TYPE_FIXED)
}

/// The non-null text `op` writes into `column`, if it names it.
fn named_text<'a>(op: &'a ValidOp, column: &str) -> Option<&'a str> {
    op.values.iter().find_map(|(name, value)| match value {
        TypedValue::Text(Some(text)) if name == column => Some(text.as_str()),
        _ => None,
    })
}
