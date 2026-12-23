//! Applying one uploaded op inside its own savepoint: validate → lock and
//! read the current row → a note's own checks → a conflict over a note's
//! text → the conflict rules → the parent check → the account's limits →
//! write → log → cascade. A failure rolls back to the savepoint and is logged
//! `rejected`, so one bad op never takes the rest of its batch down with it:
//! a batch that always fails would stop the device downloading for good.

pub mod cascade;
pub(crate) mod failure;
pub(crate) mod note_conflict;
pub mod note_envelope;
pub mod notes;
pub mod parents;
pub mod rules;
pub mod task_types;
pub mod validate;
pub mod write;

use serde::ser::SerializeMap;
use serde::{Deserialize, Serialize, Serializer};
use serde_json::Value;
use sqlx::PgConnection;

use self::cascade::Trigger;
use self::failure::Failure;
use self::note_conflict::Resolved;
use self::rules::Adjusted;
use self::validate::{OpKind, ValidOp};
use self::write::{CurrentRow, WriteOutcome};
use crate::capabilities::{enforce, Capabilities};
use crate::changelog::{self, Entry, Status};
use crate::schema::Columns;

/// One op as the desktop connector sends it — PowerSync's `CrudEntry`.
/// `op` stays a string until validation so an unknown kind is rejected as
/// that op alone rather than failing the whole request.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadOp {
    pub op_id: i64,
    pub op: String,
    pub table: String,
    pub id: String,
    #[serde(default)]
    pub data: Value,
    #[serde(default)]
    pub metadata: Value,
}

/// Who is uploading: the verified user, the device and PowerSync client
/// the request's headers name, and what the user's account may hold.
pub struct OpContext<'a> {
    pub user_id: &'a str,
    pub device_id: &'a str,
    pub client_id: &'a str,
    pub columns: &'a Columns,
    pub capabilities: &'a Capabilities,
}

/// One op's answer, in the order the ops arrived.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpResult {
    Applied,
    Ignored(String),
    Rejected { code: u16, reason: String },
}

impl Serialize for OpResult {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            OpResult::Applied => {
                let mut map = serializer.serialize_map(Some(1))?;
                map.serialize_entry("status", "applied")?;
                map.end()
            }
            OpResult::Ignored(reason) => {
                let mut map = serializer.serialize_map(Some(2))?;
                map.serialize_entry("status", "ignored")?;
                map.serialize_entry("reason", reason)?;
                map.end()
            }
            OpResult::Rejected { code, reason } => {
                let mut map = serializer.serialize_map(Some(3))?;
                map.serialize_entry("status", "rejected")?;
                map.serialize_entry("code", code)?;
                map.serialize_entry("reason", reason)?;
                map.end()
            }
        }
    }
}

/// Applies `op` inside `SAVEPOINT op`. `Err` means the transaction itself
/// is unusable — the caller must fail the whole request.
pub async fn apply_op(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op: &UploadOp,
) -> Result<OpResult, sqlx::Error> {
    sqlx::query!("SAVEPOINT op").execute(&mut *conn).await?;
    match run(conn, ctx, op).await {
        Ok(result) => {
            sqlx::query!("RELEASE SAVEPOINT op")
                .execute(&mut *conn)
                .await?;
            Ok(result)
        }
        Err(Failure::Rejected { code, reason }) => {
            sqlx::query!("ROLLBACK TO SAVEPOINT op")
                .execute(&mut *conn)
                .await?;
            sqlx::query!("RELEASE SAVEPOINT op")
                .execute(&mut *conn)
                .await?;
            let entry = Entry {
                op_id: op.op_id,
                table: &op.table,
                row_id: &op.id,
                operation: &op.op,
                status: Status::Rejected,
                changed: &notes::loggable(&op.table, &op.data),
                previous: None,
            };
            changelog::record_rejected(conn, ctx, &entry).await?;
            tracing::info!(user = ctx.user_id, table = %op.table, code, reason = %reason, "upload: op rejected");
            Ok(OpResult::Rejected { code, reason })
        }
        Err(Failure::Transient(err)) => Err(err),
    }
}

/// validate → lock → notes → note conflict → rules → parents → limits →
/// write → log → cascade, all inside the savepoint.
async fn run(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op: &UploadOp,
) -> Result<OpResult, Failure> {
    let valid = validate::validate(ctx.columns, op)
        .map_err(|reason| Failure::Rejected { code: 400, reason })?;
    let current = write::lock_current(conn, ctx.user_id, &valid).await?;
    if let Some((code, reason)) = notes::refusal(&valid, current.as_ref()) {
        return Err(Failure::Rejected {
            code,
            reason: reason.to_string(),
        });
    }

    let Resolved { op: valid, trimmed } =
        note_conflict::resolve(conn, ctx, op, valid, current.as_ref()).await?;
    // The log names only the columns that were left for the note itself.
    let left = trimmed.then(|| changelog::changed_as_applied(&op.data, &valid));
    let data = left.as_ref().unwrap_or(&op.data);
    if trimmed
        && valid
            .values
            .iter()
            .all(|(column, _)| column == "updated_at")
    {
        return ignored(conn, ctx, op, data, note_conflict::KEPT.to_string()).await;
    }

    let (adjusted, inherited_deleted_at) =
        match rules::adjust(conn, ctx, valid, current.as_ref()).await? {
            Adjusted::Apply {
                op,
                inherited_deleted_at,
            } => (op, inherited_deleted_at),
            Adjusted::Ignore(reason) => return ignored(conn, ctx, op, data, reason).await,
        };
    let deletes_task = adjusted.kind == OpKind::Delete && adjusted.table == "tasks";
    if deletes_task && cascade::has_running_entry(conn, ctx.user_id, &adjusted.id).await? {
        return Err(Failure::Rejected {
            code: 409,
            reason: "a timer is running on the task".to_string(),
        });
    }
    if let Some(reason) = parents::missing_parent(conn, ctx.user_id, &adjusted).await? {
        return Err(Failure::Rejected {
            code: 409,
            reason: reason.to_string(),
        });
    }
    if let Some(reason) =
        task_types::refusal(conn, ctx.user_id, &adjusted, current.as_ref()).await?
    {
        return Err(Failure::Rejected {
            code: 409,
            reason: reason.to_string(),
        });
    }
    if let Some(reason) = enforce::plan_refusal(conn, ctx, &adjusted, current.as_ref()).await? {
        return Err(Failure::Rejected {
            code: 402,
            reason: reason.to_string(),
        });
    }

    let written = if trimmed {
        // A PUT without its text is no whole row any more, so Postgres would
        // refuse to insert it, though the note is there to be updated.
        let patch = ValidOp {
            kind: OpKind::Patch,
            ..adjusted.clone()
        };
        write::write(conn, ctx.user_id, &patch, true).await?
    } else {
        write::write(conn, ctx.user_id, &adjusted, current.is_some()).await?
    };
    match written {
        WriteOutcome::Written => {
            log_applied(conn, ctx, op, &adjusted, current.as_ref()).await?;
            let trigger = Trigger {
                op_id: op.op_id,
                table: adjusted.table,
                id: &adjusted.id,
            };
            if let Some(deleted_at) = &inherited_deleted_at {
                cascade::after_inherited_delete(conn, ctx, &trigger, deleted_at).await?;
            }
            let before = current
                .as_ref()
                .and_then(|row| row.get("deleted_at"))
                .and_then(Value::as_str);
            let after = rules::deleted_at_after(&adjusted, current.as_ref());
            cascade::after_write(conn, ctx, &trigger, before, after.as_deref()).await?;
            if matches!(adjusted.table, "clients" | "workspaces") {
                // a deleted client's link stops working with it
                crate::share_links::forget_deleted_clients(conn, ctx.user_id).await?;
            }
            if matches!(adjusted.table, "projects" | "clients" | "workspaces") {
                // and a deleted project's guest links with it
                crate::project_share_links::forget_deleted_projects(conn, ctx.user_id).await?;
            }
            if deletes_task {
                cascade::after_task_delete(conn, ctx, &trigger, current.as_ref()).await?;
            }
            // Last, after everything that goes with it is gone. A row left
            // naming it would stop the sync of every device of the account.
            if adjusted.kind == OpKind::Delete
                && parents::still_named(conn, ctx.user_id, adjusted.table, &adjusted.id).await?
            {
                return Err(Failure::Rejected {
                    code: 409,
                    reason: parents::STILL_NAMED.to_string(),
                });
            }
            Ok(OpResult::Applied)
        }
        WriteOutcome::NoSuchRow => {
            // Without a stored note nobody can tell whether its text had to
            // be encrypted, so none of it is logged.
            let changed = notes::loggable(&op.table, &op.data);
            ignored(conn, ctx, op, &changed, "no such row".to_string()).await
        }
        WriteOutcome::OwnedByAnotherUser => Err(Failure::another_users_row()),
    }
}

async fn log_applied(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op: &UploadOp,
    applied: &ValidOp,
    current: Option<&CurrentRow>,
) -> Result<(), sqlx::Error> {
    if changelog::is_heartbeat_only(applied, current) {
        return Ok(());
    }
    let changed = match applied.kind {
        // A DELETE's data is never checked, so a note's may hold its text.
        OpKind::Delete => notes::loggable(applied.table, &op.data),
        OpKind::Put | OpKind::Patch => changelog::changed_as_applied(&op.data, applied),
    };
    let entry = Entry {
        op_id: op.op_id,
        table: applied.table,
        row_id: &applied.id,
        operation: applied.kind.as_str(),
        status: Status::Applied,
        changed: &changed,
        previous: changelog::previous(applied, current),
    };
    changelog::record(conn, ctx, &entry).await
}

async fn ignored(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op: &UploadOp,
    changed: &Value,
    reason: String,
) -> Result<OpResult, Failure> {
    let entry = Entry {
        op_id: op.op_id,
        table: &op.table,
        row_id: &op.id,
        operation: &op.op,
        status: Status::Ignored,
        changed,
        previous: None,
    };
    changelog::record(conn, ctx, &entry).await?;
    Ok(OpResult::Ignored(reason))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn results_serialise_as_the_protocol_says() {
        assert_eq!(
            serde_json::to_value(OpResult::Applied).unwrap(),
            json!({ "status": "applied" })
        );
        assert_eq!(
            serde_json::to_value(OpResult::Ignored("no such row".into())).unwrap(),
            json!({ "status": "ignored", "reason": "no such row" })
        );
        assert_eq!(
            serde_json::to_value(OpResult::Rejected {
                code: 409,
                reason: "dup".into()
            })
            .unwrap(),
            json!({ "status": "rejected", "code": 409, "reason": "dup" })
        );
    }
}
