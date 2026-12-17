//! Two devices wrote the same note's text: neither version is lost. The
//! note keeps the text the server has, and the other one is kept as a second
//! note, the conflict copy (`conflict_of` names the note). One device's next
//! saves continue its copy.
//!
//! `body_rev` names a version of the text, `body_base` the one it was written
//! on top of. An edit on top of the stored version is no conflict. The server
//! never reads a text, it only moves it: an encrypted one stays encrypted.
//!
//! Runs after the refusals (`notes`) and before the conflict rules, whose
//! back-fill rule would drop a text written while signed out. All of it is in
//! the op's savepoint, so a copy goes when the op is refused later on.

use serde_json::{Map, Value};
use sqlx::PgConnection;

use super::failure::Failure;
use super::notes::{sent, NOTES};
use super::validate::{self, OpKind, ValidOp};
use super::write::{self, CurrentRow, WriteOutcome};
use super::{cascade, parents, rules, OpContext, UploadOp};
use crate::changelog::{self, Entry, Status};

/// The answer for an op that had nothing but a text to write.
pub const KEPT: &str = "kept as a separate copy";

/// The columns that make up a note's text.
pub const TEXT_COLUMNS: [&str; 3] = ["body", "body_rev", "body_base"];

/// The columns that say where a note belongs.
const PLACE_COLUMNS: [&str; 3] = ["workspace_id", "client_id", "project_id"];

/// What is left of the op for the note itself.
pub(super) struct Resolved {
    pub op: ValidOp,
    /// Whether some of the op's columns were taken out of it.
    pub trimmed: bool,
}

impl Resolved {
    fn whole(op: ValidOp) -> Resolved {
        Resolved { op, trimmed: false }
    }

    fn only(mut op: ValidOp, keep: impl Fn(&str) -> bool) -> Resolved {
        op.values.retain(|(column, _)| keep(column));
        Resolved { op, trimmed: true }
    }
}

/// Keeps the op's text apart if it was not written on top of the stored one.
/// `valid` is `op`, validated; `current` the note, locked.
pub(super) async fn resolve(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op: &UploadOp,
    valid: ValidOp,
    current: Option<&CurrentRow>,
) -> Result<Resolved, Failure> {
    let Some(stored) = current.filter(|_| valid.table == NOTES) else {
        return Ok(Resolved::whole(valid));
    };
    let Some(rev) = sent(&valid, "body_rev").flatten().map(str::to_string) else {
        return Ok(Resolved::whole(valid));
    };
    let base = sent(&valid, "body_base").flatten().map(str::to_string);
    let edit = Edit {
        op,
        note: &valid.id,
        rev: &rev,
    };
    if rules::is_set(stored.get("deleted_at")) {
        // Deleting wins, so no new copy. But a copy that is still there is
        // where this device's text went before, and goes on.
        return match edit.copy_to_continue(conn, ctx, base.as_deref()).await? {
            Some(copy) => {
                edit.continue_copy(conn, ctx, &copy).await?;
                Ok(without_text(valid))
            }
            None => Ok(Resolved::whole(valid)),
        };
    }
    let stored_rev = stored.get("body_rev").and_then(Value::as_str);
    if stored_rev == Some(&rev) {
        return Ok(Resolved::whole(valid));
    }
    if base.is_some() && stored_rev == base.as_deref() {
        return Ok(on_top_of_the_stored_text(valid, stored));
    }
    // Deleting wins: what the op deletes needs no copy.
    if sent(&valid, "deleted_at").flatten().is_some() {
        return Ok(Resolved::whole(valid));
    }

    if !edit.is_kept(conn, ctx).await? && !edit.was_stored(conn, ctx).await? {
        match edit.copy_to_continue(conn, ctx, base.as_deref()).await? {
            Some(copy) => edit.continue_copy(conn, ctx, &copy).await?,
            None => edit.insert_copy(conn, ctx, stored).await?,
        }
    }
    Ok(without_text(valid))
}

fn without_text(op: ValidOp) -> Resolved {
    Resolved::only(op, |column| !TEXT_COLUMNS.contains(&column))
}

/// No conflict, so the op goes on as it is, unless it is a back-fill the
/// rules would ignore as older (another device renamed the note meanwhile,
/// say): then its text alone is written, for nobody else has that text.
fn on_top_of_the_stored_text(op: ValidOp, stored: &CurrentRow) -> Resolved {
    if rules::older_backfill(&op, Some(stored)).is_none() {
        return Resolved::whole(op);
    }
    let op = ValidOp {
        metadata: None,
        ..op
    };
    Resolved::only(op, |column| TEXT_COLUMNS.contains(&column))
}

/// A text that was not written on top of the stored one.
struct Edit<'a> {
    op: &'a UploadOp,
    note: &'a str,
    rev: &'a str,
}

impl Edit<'_> {
    /// What the ids of the note's copies start with.
    fn copy_prefix(&self) -> String {
        format!("{}:conflict:", self.note)
    }

    fn copy_id(&self) -> String {
        format!("{}{}", self.copy_prefix(), self.rev)
    }

    /// Whether a copy, deleted or not, was already made for this text.
    async fn is_kept(
        &self,
        conn: &mut PgConnection,
        ctx: &OpContext<'_>,
    ) -> Result<bool, sqlx::Error> {
        sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM notes WHERE user_id = $1 \
             AND ((conflict_of = $2 AND body_rev = $3) OR id = $4))",
        )
        .bind(ctx.user_id)
        .bind(self.note)
        .bind(self.rev)
        .bind(self.copy_id())
        .fetch_one(&mut *conn)
        .await
    }

    /// Whether the note or one of its copies once held this text: the device
    /// then sends an old version and nothing new. Only log rows of texts that
    /// were written count: the ops that reached the note, and the rows a copy
    /// was written with, be it this note's or this note itself. A refused or
    /// ignored op names its revision too, and so may a DELETE's data.
    ///
    /// The md5 is what the index holds (`0032_notes.sql`).
    async fn was_stored(
        &self,
        conn: &mut PgConnection,
        ctx: &OpContext<'_>,
    ) -> Result<bool, sqlx::Error> {
        sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM sync_change_log \
             WHERE user_id = $1 AND table_name = 'notes' \
             AND md5(changed->>'body_rev') = md5($3) AND changed->>'body_rev' = $3 \
             AND operation <> 'DELETE' \
             AND ((row_id = $2 AND status IN ('applied', 'cascade')) \
               OR (status = 'cascade' AND starts_with(row_id, $4))))",
        )
        .bind(ctx.user_id)
        .bind(self.note)
        .bind(self.rev)
        .bind(self.copy_prefix())
        .fetch_one(&mut *conn)
        .await
    }

    /// The live copy whose text this one was written on top of.
    async fn copy_to_continue(
        &self,
        conn: &mut PgConnection,
        ctx: &OpContext<'_>,
        base: Option<&str>,
    ) -> Result<Option<String>, sqlx::Error> {
        sqlx::query_scalar(
            "SELECT id FROM notes WHERE user_id = $1 AND conflict_of = $2 AND body_rev = $3 \
             AND deleted_at IS NULL ORDER BY id LIMIT 1 FOR UPDATE",
        )
        .bind(ctx.user_id)
        .bind(self.note)
        .bind(base)
        .fetch_optional(&mut *conn)
        .await
    }

    /// Writes the text, and nothing else of the op, onto `copy`.
    async fn continue_copy(
        &self,
        conn: &mut PgConnection,
        ctx: &OpContext<'_>,
        copy: &str,
    ) -> Result<(), Failure> {
        let mut data = self.sent_columns();
        data.retain(|column, _| column == "updated_at" || TEXT_COLUMNS.contains(&column.as_str()));
        let write = self.copy_op(ctx, OpKind::Patch, copy, &data)?;
        let before = write::lock_current(conn, ctx.user_id, &write).await?;
        self.write_copy(conn, ctx, &write, before.as_ref()).await
    }

    /// Makes a copy: the stored note with the op's values on top. It goes
    /// where the op puts the note only if everything above that place exists
    /// and is live, so that a copy is always visible.
    async fn insert_copy(
        &self,
        conn: &mut PgConnection,
        ctx: &OpContext<'_>,
        stored: &CurrentRow,
    ) -> Result<(), Failure> {
        let mut data = stored.clone();
        data.remove("id");
        data.extend(self.sent_columns());
        data.insert("conflict_of".to_string(), self.note.into());
        let written_at = data["updated_at"].clone();
        data.insert("created_at".to_string(), written_at);

        let id = self.copy_id();
        let mut copy = self.copy_op(ctx, OpKind::Put, &id, &data)?;
        let missing = parents::missing_parent(conn, ctx.user_id, &copy).await?;
        let deleted = cascade::deleted_ancestor(conn, ctx.user_id, &copy, None).await?;
        if missing.is_some() || deleted.is_some() {
            for column in PLACE_COLUMNS {
                data.insert(column.to_string(), stored[column].clone());
            }
            copy = self.copy_op(ctx, OpKind::Put, &id, &data)?;
        }
        self.write_copy(conn, ctx, &copy, None).await
    }

    /// The op's data; validated, so always an object.
    fn sent_columns(&self) -> Map<String, Value> {
        self.op.data.as_object().cloned().unwrap_or_default()
    }

    fn copy_op(
        &self,
        ctx: &OpContext<'_>,
        kind: OpKind,
        id: &str,
        data: &Map<String, Value>,
    ) -> Result<ValidOp, Failure> {
        let op = UploadOp {
            op_id: self.op.op_id,
            op: kind.as_str().to_string(),
            table: NOTES.to_string(),
            id: id.to_string(),
            data: Value::Object(data.clone()),
            metadata: Value::Null,
        };
        validate::validate(ctx.columns, &op)
            .map_err(|reason| Failure::Rejected { code: 400, reason })
    }

    /// Writes the copy and logs it as a cascade of the op.
    async fn write_copy(
        &self,
        conn: &mut PgConnection,
        ctx: &OpContext<'_>,
        copy: &ValidOp,
        before: Option<&CurrentRow>,
    ) -> Result<(), Failure> {
        let outcome = write::write(conn, ctx.user_id, copy, before.is_some()).await?;
        if outcome != WriteOutcome::Written {
            // Refused, so the device keeps the text among its lost changes.
            return Err(Failure::another_users_row());
        }
        let entry = Entry {
            op_id: self.op.op_id,
            table: NOTES,
            row_id: &copy.id,
            operation: copy.kind.as_str(),
            status: Status::Cascade,
            changed: &Value::Object(copy.values_as_json()),
            previous: changelog::previous(copy, before),
        };
        changelog::record(conn, ctx, &entry).await?;
        Ok(())
    }
}
