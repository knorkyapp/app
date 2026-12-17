//! `sync_change_log`: one row per uploaded op (and, from the cascade, per
//! row an op soft-deleted), keyed so a re-sent chunk adds nothing and is
//! answered from here rather than written again — and the one exception,
//! heartbeat-only patches, which are applied but never logged.

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use serde_json::{Map, Value};
use sqlx::PgConnection;

use crate::apply::failure::is_transient;
use crate::apply::note_conflict::TEXT_COLUMNS;
use crate::apply::validate::{OpKind, TypedValue, ValidOp};
use crate::apply::write::CurrentRow;
use crate::apply::{OpContext, OpResult, UploadOp};

/// The columns a running timer's heartbeat touches. A `time_entries` PATCH
/// naming only these, against an entry that is still running, is not
/// logged: one running timer would otherwise write ~5,800 rows a day.
const HEARTBEAT_COLUMNS: [&str; 4] = [
    "duration_ms",
    "heartbeat_at",
    "owner_device_id",
    "updated_at",
];

/// A log row's `status`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Applied,
    Ignored,
    Rejected,
    /// A row the server wrote because of the op: a descendant soft-deleted
    /// with its parent, or a note's conflict copy.
    Cascade,
}

impl Status {
    fn as_str(self) -> &'static str {
        match self {
            Status::Applied => "applied",
            Status::Ignored => "ignored",
            Status::Rejected => "rejected",
            Status::Cascade => "cascade",
        }
    }
}

/// One op's log row, before it is written.
pub struct Entry<'a> {
    pub op_id: i64,
    pub table: &'a str,
    pub row_id: &'a str,
    pub operation: &'a str,
    pub status: Status,
    /// The op's data as sent — `{}` for a DELETE.
    pub changed: &'a Value,
    /// The same columns as they were (the whole row for a DELETE), or
    /// `None` when there was no row.
    pub previous: Option<Value>,
}

/// Appends `entry`. If this op (same user, client, op id, table and row) is
/// already logged nothing changes — which is what makes a re-sent chunk
/// harmless — unless the logged row says `rejected` and this one does not:
/// a re-sent rejected op is evaluated again, and its row then says what
/// actually happened.
pub async fn record(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    entry: &Entry<'_>,
) -> Result<(), sqlx::Error> {
    let changed = as_logged(entry.changed);
    sqlx::query!(
        "INSERT INTO sync_change_log \
           (user_id, device_id, client_id, op_id, table_name, row_id, operation, status, changed, previous, client_time) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) \
         ON CONFLICT (user_id, client_id, op_id, table_name, row_id, (status = 'cascade')) DO UPDATE SET \
           device_id = EXCLUDED.device_id, operation = EXCLUDED.operation, status = EXCLUDED.status, \
           changed = EXCLUDED.changed, previous = EXCLUDED.previous, client_time = EXCLUDED.client_time, \
           applied_at = now() \
         WHERE sync_change_log.status = 'rejected' AND EXCLUDED.status <> 'rejected'",
        ctx.user_id,
        ctx.device_id,
        ctx.client_id,
        entry.op_id,
        entry.table,
        entry.row_id,
        entry.operation,
        entry.status.as_str(),
        changed,
        entry.previous,
        client_time(&changed),
    )
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Logs a rejected op without ever failing the request over the row itself.
/// A row Postgres cannot store (a NUL in the data or an identifier) is
/// retried with `changed = {}` and NUL-free identifiers; if even that is
/// refused, it is skipped with a warning. Each attempt runs in its own
/// savepoint, so a refusal leaves the batch's transaction usable. `Err` only
/// for a transient failure, which fails the request so the client retries.
pub async fn record_rejected(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    entry: &Entry<'_>,
) -> Result<(), sqlx::Error> {
    if try_record(conn, ctx, entry).await? {
        return Ok(());
    }
    let (table, row_id, operation) = (
        sanitised(entry.table),
        sanitised(entry.row_id),
        sanitised(entry.operation),
    );
    let no_changes = Value::Object(Map::new());
    let fallback = Entry {
        op_id: entry.op_id,
        table: &table,
        row_id: &row_id,
        operation: &operation,
        status: entry.status,
        changed: &no_changes,
        previous: None,
    };
    if !try_record(conn, ctx, &fallback).await? {
        tracing::warn!(user = ctx.user_id, table = %table, op_id = entry.op_id, "upload: a rejected op could not be logged");
    }
    Ok(())
}

/// One attempt at [`record`] inside `SAVEPOINT log`: `Ok(false)` when
/// Postgres refused the row itself.
async fn try_record(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    entry: &Entry<'_>,
) -> Result<bool, sqlx::Error> {
    sqlx::query!("SAVEPOINT log").execute(&mut *conn).await?;
    let stored = match record(conn, ctx, entry).await {
        Ok(()) => true,
        Err(sqlx::Error::Database(db)) if !db.code().is_some_and(|code| is_transient(&code)) => {
            let message = db.message().lines().next().unwrap_or_default().to_string();
            tracing::warn!(user = ctx.user_id, error = %message, "upload: the change log refused a row");
            sqlx::query!("ROLLBACK TO SAVEPOINT log")
                .execute(&mut *conn)
                .await?;
            false
        }
        Err(err) => return Err(err),
    };
    sqlx::query!("RELEASE SAVEPOINT log")
        .execute(&mut *conn)
        .await?;
    Ok(stored)
}

/// `text` with every NUL (which Postgres cannot store) replaced by U+FFFD.
fn sanitised(text: &str) -> String {
    text.replace('\0', "\u{FFFD}")
}

/// `data` as the log stores it: a DELETE's `null` is `{}`.
fn as_logged(data: &Value) -> Value {
    match data {
        Value::Null => Value::Object(Map::new()),
        other => other.clone(),
    }
}

/// The ops of one upload that this client already has in the log, keyed by
/// `(op_id, table, row_id)`.
pub struct AlreadyLogged(HashMap<(i64, String, String), Logged>);

struct Logged {
    operation: String,
    status: String,
    changed: Value,
}

/// One query for the whole batch: the log rows this user's client already
/// has under any of `op_ids`.
pub async fn already_logged(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op_ids: &[i64],
) -> Result<AlreadyLogged, sqlx::Error> {
    let rows = sqlx::query!(
        "SELECT op_id, table_name, row_id, operation, status, changed FROM sync_change_log \
         WHERE user_id = $1 AND client_id = $2 AND op_id = ANY($3) AND status <> 'cascade'",
        ctx.user_id,
        ctx.client_id,
        op_ids,
    )
    .fetch_all(&mut *conn)
    .await?;
    let logged = rows
        .into_iter()
        .map(|row| {
            (
                (row.op_id, row.table_name, row.row_id),
                Logged {
                    operation: row.operation,
                    status: row.status,
                    changed: row.changed,
                },
            )
        })
        .collect();
    Ok(AlreadyLogged(logged))
}

impl AlreadyLogged {
    /// The answer `op` already got, if it re-sends an op that was applied or
    /// ignored: same op id, table, row, operation and data (the data as
    /// logged, i.e. without an undelete that "deleting wins" dropped). A
    /// rejected op, or a reused op id carrying a different change, is `None`
    /// and is evaluated afresh.
    pub fn replay(&self, op: &UploadOp) -> Option<OpResult> {
        let logged = self.0.get(&(op.op_id, op.table.clone(), op.id.clone()))?;
        if logged.operation != op.op || !same_change(&op.table, &logged.changed, &op.data) {
            return None;
        }
        match logged.status.as_str() {
            "applied" => Some(OpResult::Applied),
            // The log does not keep the original ignore reason, so a replay
            // cannot repeat it; "already applied" would be wrong for an op
            // that was never written.
            "ignored" => Some(OpResult::Ignored("already recorded".to_string())),
            _ => None,
        }
    }
}

/// Whether a logged `changed` records the op that sent `data`: equal to it,
/// or equal to it without the `deleted_at: null` that "deleting wins" drops.
/// A note's may also lack its text, which went into a conflict copy, or hold
/// nothing else (`apply::note_conflict`).
fn same_change(table: &str, logged: &Value, data: &Value) -> bool {
    *logged == as_logged(data)
        || *logged == without_undelete(data)
        || (table == "notes" && data.get("body").is_some() && same_but_for_the_text(logged, data))
}

fn same_but_for_the_text(logged: &Value, data: &Value) -> bool {
    let is_text = |column: &str| TEXT_COLUMNS.contains(&column);
    *logged == only_columns(data, |column| !is_text(column))
        || *logged == only_columns(data, is_text)
}

fn without_undelete(data: &Value) -> Value {
    if data.get("deleted_at").is_some_and(Value::is_null) {
        only_columns(data, |column| column != "deleted_at")
    } else {
        as_logged(data)
    }
}

/// `data` with only the columns `keep` names; what is no object stays as it is.
fn only_columns(data: &Value, keep: impl Fn(&str) -> bool) -> Value {
    match data {
        Value::Object(map) => Value::Object(
            map.iter()
                .filter(|(column, _)| keep(column))
                .map(|(column, value)| (column.clone(), value.clone()))
                .collect(),
        ),
        other => as_logged(other),
    }
}

/// What the log keeps as `changed` for an applied op: the data as sent,
/// minus any column the conflict rules dropped (an undelete that "deleting
/// wins" refused) — the history never claims a change that was not made.
pub fn changed_as_applied(data: &Value, applied: &ValidOp) -> Value {
    match (applied.kind, data) {
        (OpKind::Put | OpKind::Patch, Value::Object(map)) => Value::Object(
            map.iter()
                .filter(|(column, _)| applied.values.iter().any(|(name, _)| name == *column))
                .map(|(column, value)| (column.clone(), value.clone()))
                .collect(),
        ),
        _ => as_logged(data),
    }
}

/// What the log keeps as `changed` for a row the server wrote itself: the
/// columns of `op`.
pub fn values_as_json(op: &ValidOp) -> Value {
    let json = |value: &TypedValue| match value {
        TypedValue::Text(text) => Value::from(text.clone()),
        TypedValue::Integer(integer) => Value::from(*integer),
        TypedValue::Real(real) => Value::from(*real),
    };
    Value::Object(
        op.values
            .iter()
            .map(|(column, value)| (column.clone(), json(value)))
            .collect(),
    )
}

/// What the log keeps as `previous` for `op` against `current`: for a
/// DELETE the whole row it removed, otherwise the stored values of exactly
/// the columns the op sent.
pub fn previous(op: &ValidOp, current: Option<&CurrentRow>) -> Option<Value> {
    let current = current?;
    let values = match op.kind {
        OpKind::Delete => current.clone(),
        OpKind::Put | OpKind::Patch => op
            .values
            .iter()
            .map(|(column, _)| {
                (
                    column.clone(),
                    current.get(column).cloned().unwrap_or(Value::Null),
                )
            })
            .collect(),
    };
    Some(Value::Object(values))
}

/// Whether `op` is a heartbeat and nothing else: a `time_entries` PATCH
/// naming only [`HEARTBEAT_COLUMNS`], against an entry that is still
/// running (`end_time` NULL).
pub fn is_heartbeat_only(op: &ValidOp, current: Option<&CurrentRow>) -> bool {
    let running = current.is_some_and(|row| row.get("end_time").is_none_or(Value::is_null));
    op.table == "time_entries"
        && op.kind == OpKind::Patch
        && !op.values.is_empty()
        && op
            .values
            .iter()
            .all(|(column, _)| HEARTBEAT_COLUMNS.contains(&column.as_str()))
        && running
}

/// The device's own clock for the change: the op's `updated_at`, if it is
/// an RFC 3339 timestamp. Informational only — nothing is decided by it.
fn client_time(changed: &Value) -> Option<DateTime<Utc>> {
    let text = changed.get("updated_at")?.as_str()?;
    DateTime::parse_from_rfc3339(text)
        .ok()
        .map(|time| time.with_timezone(&Utc))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::apply::validate::TypedValue;

    fn entry_patch(columns: &[&str]) -> ValidOp {
        ValidOp {
            kind: OpKind::Patch,
            table: "time_entries",
            id: "e1".to_string(),
            values: columns
                .iter()
                .map(|c| (c.to_string(), TypedValue::Text(None)))
                .collect(),
            metadata: None,
        }
    }

    fn row(end_time: Value) -> CurrentRow {
        json!({ "id": "e1", "end_time": end_time, "note": "n" })
            .as_object()
            .unwrap()
            .clone()
    }

    #[test]
    fn a_heartbeat_is_only_a_heartbeat_on_a_running_entry() {
        let beat = entry_patch(&["duration_ms", "heartbeat_at", "updated_at"]);
        assert!(is_heartbeat_only(&beat, Some(&row(Value::Null))));
        assert!(!is_heartbeat_only(
            &beat,
            Some(&row(json!("2026-09-01T10:00:00Z")))
        ));
        assert!(!is_heartbeat_only(&beat, None));
        assert!(!is_heartbeat_only(
            &entry_patch(&["note"]),
            Some(&row(Value::Null))
        ));
        assert!(!is_heartbeat_only(
            &entry_patch(&[]),
            Some(&row(Value::Null))
        ));

        let mut on_a_task = beat.clone();
        on_a_task.table = "tasks";
        assert!(!is_heartbeat_only(&on_a_task, Some(&row(Value::Null))));
    }

    #[test]
    fn previous_holds_the_sent_columns_or_the_whole_deleted_row() {
        let current = row(Value::Null);
        assert_eq!(
            previous(&entry_patch(&["note", "heartbeat_at"]), Some(&current)),
            Some(json!({ "note": "n", "heartbeat_at": null }))
        );
        let mut delete = entry_patch(&[]);
        delete.kind = OpKind::Delete;
        assert_eq!(
            previous(&delete, Some(&current)),
            Some(Value::Object(current.clone()))
        );
        assert_eq!(previous(&entry_patch(&["note"]), None), None);
    }

    #[test]
    fn sanitising_replaces_every_nul() {
        assert_eq!(sanitised("a\u{0}b\u{0}"), "a\u{FFFD}b\u{FFFD}");
        assert_eq!(sanitised("plain"), "plain");
    }

    #[test]
    fn a_replay_needs_the_same_op_and_data_and_an_applied_or_ignored_row() {
        let logged = |status: &str, changed: Value| {
            let row = Logged {
                operation: "PATCH".to_string(),
                status: status.to_string(),
                changed,
            };
            AlreadyLogged(HashMap::from([(
                (7, "tasks".to_string(), "t1".to_string()),
                row,
            )]))
        };
        let op = |op_id: i64, kind: &str, data: Value| UploadOp {
            op_id,
            op: kind.to_string(),
            table: "tasks".to_string(),
            id: "t1".to_string(),
            data,
            metadata: Value::Null,
        };
        let title = json!({ "title": "x" });

        assert_eq!(
            logged("applied", title.clone()).replay(&op(7, "PATCH", title.clone())),
            Some(OpResult::Applied)
        );
        assert!(matches!(
            logged("ignored", title.clone()).replay(&op(7, "PATCH", title.clone())),
            Some(OpResult::Ignored(_))
        ));
        assert_eq!(
            logged("rejected", title.clone()).replay(&op(7, "PATCH", title.clone())),
            None
        );
        assert_eq!(
            logged("applied", title.clone()).replay(&op(7, "PATCH", json!({ "title": "y" }))),
            None
        );
        assert_eq!(
            logged("applied", title.clone()).replay(&op(7, "PUT", title.clone())),
            None
        );
        assert_eq!(
            logged("applied", title.clone()).replay(&op(8, "PATCH", title)),
            None
        );
        assert_eq!(
            logged("applied", json!({})).replay(&op(7, "DELETE", Value::Null)),
            None
        );
        let delete = AlreadyLogged(HashMap::from([(
            (7, "tasks".to_string(), "t1".to_string()),
            Logged {
                operation: "DELETE".to_string(),
                status: "applied".to_string(),
                changed: json!({}),
            },
        )]));
        assert_eq!(
            delete.replay(&op(7, "DELETE", Value::Null)),
            Some(OpResult::Applied)
        );
    }

    #[test]
    fn a_replayed_ignored_op_says_it_was_already_recorded_not_applied() {
        let logged = AlreadyLogged(HashMap::from([(
            (7, "tasks".to_string(), "t1".to_string()),
            Logged {
                operation: "PATCH".to_string(),
                status: "ignored".to_string(),
                changed: json!({ "title": "x" }),
            },
        )]));
        let op = UploadOp {
            op_id: 7,
            op: "PATCH".to_string(),
            table: "tasks".to_string(),
            id: "t1".to_string(),
            data: json!({ "title": "x" }),
            metadata: Value::Null,
        };
        assert_eq!(
            logged.replay(&op),
            Some(OpResult::Ignored("already recorded".to_string()))
        );
    }

    #[test]
    fn client_time_reads_an_rfc3339_updated_at_and_ignores_anything_else() {
        assert!(client_time(&json!({ "updated_at": "2026-09-01T10:00:00.000Z" })).is_some());
        assert!(client_time(&json!({ "updated_at": "yesterday" })).is_none());
        assert!(client_time(&json!({ "title": "x" })).is_none());
    }
}
