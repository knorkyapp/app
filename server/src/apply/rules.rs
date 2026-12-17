//! The conflict rules, applied to a validated op against the caller's
//! locked current row, before it is written — in this order:
//!
//! 1. **Deleting wins.** A PUT or PATCH cannot clear a stored `deleted_at`;
//!    that key is dropped, the rest of the op still applies, and an op left
//!    with nothing but `updated_at` is ignored. The one exception is an op
//!    whose metadata is `"restore"`. The app has no undelete today, and its
//!    raw-table triggers never set metadata: a restore must be queued in
//!    `powersync_crud` by hand, with `"restore"` as the op's metadata.
//! 2. **A stop beats a late heartbeat.** A `time_entries` op that sets
//!    `heartbeat_at` or `owner_device_id` (a bank, a heartbeat, a claim) on
//!    an entry that is already stopped is ignored. A finished entry's
//!    duration correction names neither, and still applies.
//! 3. **Back-fill never overwrites newer data.** A `"backfill"` PUT (first
//!    sign-in) on a row the server already has applies only when it is newer
//!    — by `updated_at`, or `linked_at` for `task_links`; a `task_tags` row
//!    is simply already there. It still writes only the columns it sent.
//! 4. **A row landing under a deleted ancestor is written deleted**, with
//!    the ancestor's `deleted_at`: a PUT, or a PATCH that moves the row by
//!    changing one of its parent keys (see [`cascade::deleted_ancestor`]).
//!    The server-side delete gets its own `cascade` log row, and a task
//!    written deleted this way takes its live entries with it. A `"restore"`
//!    op is exempt: an explicit undelete means the user wants the row back,
//!    and restoring its ancestors is theirs to do too.
//!
//! The fifth rule, the cascade, runs after the write: see `cascade`.

use std::cmp::Ordering;

use chrono::DateTime;
use serde_json::Value;
use sqlx::PgConnection;

use super::cascade;
use super::validate::{OpKind, TypedValue, ValidOp};
use super::write::CurrentRow;
use super::OpContext;

pub const RESTORE: &str = "restore";
pub const BACKFILL: &str = "backfill";

/// What the rules decided: write this (possibly trimmed) op, or skip it
/// with a reason.
#[derive(Debug)]
pub enum Adjusted {
    Apply {
        op: ValidOp,
        /// Rule 4: the deleted ancestor's `deleted_at`, which the op now
        /// writes onto its row.
        inherited_deleted_at: Option<String>,
    },
    Ignore(String),
}

impl Adjusted {
    fn apply(op: ValidOp) -> Adjusted {
        Adjusted::Apply {
            op,
            inherited_deleted_at: None,
        }
    }
}

/// Called by `apply_op` after validation and the `FOR UPDATE` read.
pub async fn adjust(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op: ValidOp,
    current: Option<&CurrentRow>,
) -> Result<Adjusted, sqlx::Error> {
    if op.kind == OpKind::Delete {
        return Ok(Adjusted::apply(op));
    }
    let op = server_assigned(op);
    let op = match deleting_wins(op, current) {
        Ok(op) => op,
        Err(reason) => return Ok(Adjusted::Ignore(reason)),
    };
    if stopped_entry_heartbeat(&op, current) {
        return Ok(Adjusted::Ignore("entry already stopped".to_string()));
    }
    if let Some(reason) = older_backfill(&op, current) {
        return Ok(Adjusted::Ignore(reason.to_string()));
    }
    if !lands_somewhere(&op) || is_restore(&op) || deleted_at_after(&op, current).is_some() {
        return Ok(Adjusted::apply(op));
    }
    Ok(
        match cascade::deleted_ancestor(conn, ctx.user_id, &op, current).await? {
            Some(deleted_at) => Adjusted::Apply {
                op: with_value(op, "deleted_at", TypedValue::Text(Some(deleted_at.clone()))),
                inherited_deleted_at: Some(deleted_at),
            },
            None => Adjusted::apply(op),
        },
    )
}

/// Task numbers are the server's alone: whatever number a client sends is
/// dropped before the op is applied or logged. An op left with nothing but
/// `updated_at` (or nothing at all) still applies.
fn server_assigned(mut op: ValidOp) -> ValidOp {
    if op.table == "tasks" {
        op.values.retain(|(column, _)| column != "number");
    }
    op
}

/// Rule 4's reach: a PUT, or a PATCH that names one of the row's parent keys.
fn lands_somewhere(op: &ValidOp) -> bool {
    op.kind == OpKind::Put || cascade::parent_keys(op.table).any(|key| value(op, key).is_some())
}

fn is_restore(op: &ValidOp) -> bool {
    op.metadata.as_deref() == Some(RESTORE)
}

/// Rule 1. Drops a `deleted_at: null` aimed at a deleted row, unless the op
/// is a restore; `Err` when nothing but `updated_at` is left.
fn deleting_wins(mut op: ValidOp, current: Option<&CurrentRow>) -> Result<ValidOp, String> {
    let stored_deleted = current.is_some_and(|row| is_set(row.get("deleted_at")));
    let undeletes = value(&op, "deleted_at").is_some_and(TypedValue::is_null);
    if !stored_deleted || !undeletes || is_restore(&op) {
        return Ok(op);
    }
    op.values.retain(|(column, _)| column != "deleted_at");
    if op.values.iter().all(|(column, _)| column == "updated_at") {
        return Err("deleted rows stay deleted".to_string());
    }
    Ok(op)
}

/// Rule 2. Whether `op` would restart the heartbeat or the ownership of an
/// entry that has already been stopped.
fn stopped_entry_heartbeat(op: &ValidOp, current: Option<&CurrentRow>) -> bool {
    let stopped = current.is_some_and(|row| is_set(row.get("end_time")));
    let keeps_alive = ["heartbeat_at", "owner_device_id"]
        .iter()
        .any(|column| value(op, column).is_some_and(|v| !v.is_null()));
    op.table == "time_entries" && stopped && keeps_alive
}

/// Rule 3. Why a back-fill PUT must not overwrite the stored row, if it
/// must not.
pub(super) fn older_backfill(op: &ValidOp, current: Option<&CurrentRow>) -> Option<&'static str> {
    let current = current?;
    if op.kind != OpKind::Put || op.metadata.as_deref() != Some(BACKFILL) {
        return None;
    }
    let column = match op.table {
        "task_tags" => return Some("already present"),
        "task_links" => "linked_at",
        _ => "updated_at",
    };
    let incoming = match value(op, column) {
        Some(TypedValue::Text(Some(text))) => text.as_str(),
        _ => return Some("server copy is newer"),
    };
    let stored = current
        .get(column)
        .and_then(Value::as_str)
        .unwrap_or_default();
    match compare_timestamps(incoming, stored) {
        Ordering::Greater => None,
        _ => Some("server copy is newer"),
    }
}

/// Compares two of the app's ISO timestamps as instants, or as strings if
/// either one does not parse (the app's own format sorts correctly as text).
pub(crate) fn compare_timestamps(a: &str, b: &str) -> Ordering {
    match (
        DateTime::parse_from_rfc3339(a),
        DateTime::parse_from_rfc3339(b),
    ) {
        (Ok(a), Ok(b)) => a.cmp(&b),
        _ => a.cmp(b),
    }
}

/// The row's `deleted_at` once `op` is written: the op's own value if it
/// sends one, else the stored one.
pub fn deleted_at_after(op: &ValidOp, current: Option<&CurrentRow>) -> Option<String> {
    match value(op, "deleted_at") {
        Some(TypedValue::Text(text)) => text.clone(),
        _ => current
            .and_then(|row| row.get("deleted_at"))
            .and_then(Value::as_str)
            .map(str::to_string),
    }
}

fn value<'a>(op: &'a ValidOp, column: &str) -> Option<&'a TypedValue> {
    op.values
        .iter()
        .find(|(name, _)| name == column)
        .map(|(_, value)| value)
}

pub(super) fn with_value(mut op: ValidOp, column: &str, new: TypedValue) -> ValidOp {
    match op.values.iter_mut().find(|(name, _)| name == column) {
        Some((_, existing)) => *existing = new,
        None => op.values.push((column.to_string(), new)),
    }
    op
}

pub(super) fn is_set(value: Option<&Value>) -> bool {
    value.is_some_and(|v| !v.is_null())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn op(
        table: &'static str,
        kind: OpKind,
        values: Vec<(&str, TypedValue)>,
        metadata: Option<&str>,
    ) -> ValidOp {
        ValidOp {
            kind,
            table,
            id: "r1".to_string(),
            values: values
                .into_iter()
                .map(|(c, v)| (c.to_string(), v))
                .collect(),
            metadata: metadata.map(str::to_string),
        }
    }

    fn text(value: Option<&str>) -> TypedValue {
        TypedValue::Text(value.map(str::to_string))
    }

    fn row(value: Value) -> CurrentRow {
        value.as_object().unwrap().clone()
    }

    #[test]
    fn server_assigned_drops_number_only_on_tasks() {
        let values = || {
            vec![
                ("number", TypedValue::Integer(Some(9))),
                ("title", text(Some("x"))),
            ]
        };
        let task = server_assigned(op("tasks", OpKind::Put, values(), None));
        assert_eq!(task.values, vec![("title".to_string(), text(Some("x")))]);
        let other = server_assigned(op("projects", OpKind::Put, values(), None));
        assert_eq!(other.values.len(), 2);
    }

    #[test]
    fn deleting_wins_drops_only_the_undelete() {
        let deleted = row(json!({ "deleted_at": "2026-09-01T00:00:00Z" }));
        let edit = op(
            "tasks",
            OpKind::Patch,
            vec![("title", text(Some("x"))), ("deleted_at", text(None))],
            None,
        );
        let kept = deleting_wins(edit, Some(&deleted)).expect("applies");
        assert_eq!(kept.values, vec![("title".to_string(), text(Some("x")))]);

        let only = op(
            "tasks",
            OpKind::Patch,
            vec![("deleted_at", text(None)), ("updated_at", text(Some("t")))],
            None,
        );
        assert!(deleting_wins(only.clone(), Some(&deleted)).is_err());
        let restore = ValidOp {
            metadata: Some(RESTORE.to_string()),
            ..only.clone()
        };
        assert!(deleting_wins(restore, Some(&deleted)).is_ok_and(|o| o.values.len() == 2));
        let live = row(json!({ "deleted_at": null }));
        assert!(deleting_wins(only, Some(&live)).is_ok_and(|o| o.values.len() == 2));
    }

    #[test]
    fn only_a_keep_alive_on_a_stopped_entry_is_a_late_heartbeat() {
        let stopped = row(json!({ "end_time": "2026-09-01T10:00:00Z" }));
        let running = row(json!({ "end_time": null }));
        let beat = op(
            "time_entries",
            OpKind::Patch,
            vec![("heartbeat_at", text(Some("t")))],
            None,
        );
        let claim = op(
            "time_entries",
            OpKind::Patch,
            vec![("owner_device_id", text(Some("d")))],
            None,
        );
        let correction = op(
            "time_entries",
            OpKind::Patch,
            vec![("duration_ms", TypedValue::Integer(Some(1)))],
            None,
        );
        let stop = op(
            "time_entries",
            OpKind::Patch,
            vec![("heartbeat_at", text(None))],
            None,
        );
        assert!(stopped_entry_heartbeat(&beat, Some(&stopped)));
        assert!(stopped_entry_heartbeat(&claim, Some(&stopped)));
        assert!(!stopped_entry_heartbeat(&beat, Some(&running)));
        assert!(!stopped_entry_heartbeat(&correction, Some(&stopped)));
        assert!(!stopped_entry_heartbeat(&stop, Some(&stopped)));
    }

    #[test]
    fn a_backfill_needs_a_strictly_newer_timestamp() {
        let stored = row(json!({ "updated_at": "2026-09-02T10:00:00.000Z" }));
        let backfill = |at: Option<&str>| {
            let values = at
                .map(|at| vec![("updated_at", text(Some(at)))])
                .unwrap_or_default();
            op("tasks", OpKind::Put, values, Some(BACKFILL))
        };
        assert_eq!(
            older_backfill(&backfill(Some("2026-09-03T00:00:00Z")), Some(&stored)),
            None
        );
        assert!(older_backfill(&backfill(Some("2026-09-02T10:00:00Z")), Some(&stored)).is_some());
        assert!(older_backfill(&backfill(Some("2026-09-01T00:00:00Z")), Some(&stored)).is_some());
        assert!(older_backfill(&backfill(None), Some(&stored)).is_some());
        assert_eq!(older_backfill(&backfill(None), None), None);
        let plain = op("tasks", OpKind::Put, vec![], None);
        assert_eq!(older_backfill(&plain, Some(&stored)), None);
    }
}
