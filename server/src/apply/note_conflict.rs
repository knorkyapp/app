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
///
/// Deleting wins, so a deleted note gets no new copy. But settling a conflict
/// often means deleting the note and going on in its copy: a text that was
/// written on top of that copy's is then handled as an edit of the copy.
pub(super) async fn resolve(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    op: &UploadOp,
    valid: ValidOp,
    current: Option<&CurrentRow>,
) -> Result<Resolved, Failure> {
    let Some(note) = current.filter(|_| valid.table == NOTES) else {
        return Ok(Resolved::whole(valid));
    };
    let Some(rev) = sent(&valid, "body_rev").flatten() else {
        return Ok(Resolved::whole(valid));
    };
    let base = sent(&valid, "body_base").flatten();
    if !rules::is_set(note.get("deleted_at")) {
        if text(note, "body_rev") == Some(rev) {
            return Ok(Resolved::whole(valid));
        }
        if base.is_some() && text(note, "body_rev") == base {
            return Ok(on_top_of_the_stored_text(valid, note));
        }
        // Deleting wins: what the op deletes needs no copy.
        if sent(&valid, "deleted_at").flatten().is_some() {
            return Ok(Resolved::whole(valid));
        }
        Edit::of(op, &valid.id, rev, base)
            .keep(conn, ctx, note)
            .await?;
        return Ok(without_text(valid));
    }

    let Some(copy) = copy_it_came_from(conn, ctx, &valid.id, base).await? else {
        return Ok(Resolved::whole(valid));
    };
    let id = text(&copy, "id").unwrap_or_default();
    let edit = Edit::of(op, id, rev, base);
    if text(&copy, "body_rev") == base {
        edit.continue_copy(conn, ctx, id).await?;
    } else if text(&copy, "body_rev") != Some(rev) {
        edit.keep(conn, ctx, &copy).await?;
    }
    Ok(without_text(valid))
}

fn text<'a>(row: &'a CurrentRow, column: &str) -> Option<&'a str> {
    row.get(column).and_then(Value::as_str)
}

/// The live copy of `note`, or copy of its copy, whose text is or once was
/// `base`, locked. Their ids all start with the note's (see [`copy_prefix`]).
/// The one still at `base` comes first, then the smallest id, so that the
/// same op always finds the same copy.
async fn copy_it_came_from(
    conn: &mut PgConnection,
    ctx: &OpContext<'_>,
    note: &str,
    base: Option<&str>,
) -> Result<Option<CurrentRow>, sqlx::Error> {
    let row: Option<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(n) - 'user_id' - 'server_updated_at' FROM notes n \
         WHERE user_id = $1 AND deleted_at IS NULL \
         AND (conflict_of = $2 OR starts_with(id, $3)) \
         AND (body_rev = $4 OR id IN (SELECT row_id FROM sync_change_log \
           WHERE user_id = $1 AND table_name = 'notes' \
           AND md5(changed->>'body_rev') = md5($4) AND changed->>'body_rev' = $4 \
           AND operation <> 'DELETE' AND status IN ('applied', 'cascade'))) \
         ORDER BY (body_rev = $4) DESC, id LIMIT 1 FOR UPDATE",
    )
    .bind(ctx.user_id)
    .bind(note)
    .bind(copy_prefix(note))
    .bind(base)
    .fetch_optional(&mut *conn)
    .await?;
    Ok(row.and_then(|value| match value {
        Value::Object(map) => Some(map),
        _ => None,
    }))
}

/// What the ids of a note's copies start with, and so those of their copies:
/// together they are the note's family.
fn copy_prefix(note: &str) -> String {
    format!("{note}:conflict:")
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
    /// The note it is an edit of.
    note: &'a str,
    rev: &'a str,
    base: Option<&'a str>,
}

impl<'a> Edit<'a> {
    fn of(op: &'a UploadOp, note: &'a str, rev: &'a str, base: Option<&'a str>) -> Edit<'a> {
        Edit {
            op,
            note,
            rev,
            base,
        }
    }

    /// Keeps the text in a copy of `stored`, the note, unless the server has
    /// or had it.
    async fn keep(
        &self,
        conn: &mut PgConnection,
        ctx: &OpContext<'_>,
        stored: &CurrentRow,
    ) -> Result<(), Failure> {
        if self.is_kept(conn, ctx).await? || self.was_stored(conn, ctx).await? {
            return Ok(());
        }
        match self.copy_to_continue(conn, ctx).await? {
            Some(copy) => self.continue_copy(conn, ctx, &copy).await,
            None => self.insert_copy(conn, ctx, stored).await,
        }
    }

    fn copy_id(&self) -> String {
        format!("{}{}", copy_prefix(self.note), self.rev)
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

    /// Whether the note, or any copy in the family of the note the op names,
    /// once held this text: the device then sends an old version and nothing
    /// new. Only log rows of texts that were written count. A refused or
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
             AND operation <> 'DELETE' AND status IN ('applied', 'cascade') \
             AND (row_id = $2 OR starts_with(row_id, $4)))",
        )
        .bind(ctx.user_id)
        .bind(self.note)
        .bind(self.rev)
        .bind(copy_prefix(&self.op.id))
        .fetch_one(&mut *conn)
        .await
    }

    /// The live copy, in the family of the note the op names, whose text this
    /// one was written on top of.
    async fn copy_to_continue(
        &self,
        conn: &mut PgConnection,
        ctx: &OpContext<'_>,
    ) -> Result<Option<String>, sqlx::Error> {
        sqlx::query_scalar(
            "SELECT id FROM notes WHERE user_id = $1 AND body_rev = $3 \
             AND (conflict_of = $2 OR starts_with(id, $4)) \
             AND deleted_at IS NULL ORDER BY id LIMIT 1 FOR UPDATE",
        )
        .bind(ctx.user_id)
        .bind(self.note)
        .bind(self.base)
        .bind(copy_prefix(&self.op.id))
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

    /// Makes a copy: the stored note, which is live, with the op's values on
    /// top, but not a deletion: that is the original's.
    ///
    /// The place is taken whole. It is the op's only if everything above it
    /// exists and is live, so that a copy is always visible, and if the op's
    /// part of it and the stored rest do not name a client and a project.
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
        data.insert("deleted_at".to_string(), Value::Null);
        let written_at = data["updated_at"].clone();
        data.insert("created_at".to_string(), written_at);

        let id = self.copy_id();
        let mut copy = self.copy_op(ctx, OpKind::Put, &id, &data)?;
        let mixed = PLACE_COLUMNS
            .iter()
            .any(|column| self.op.data.get(column).is_none())
            && text(&data, "client_id").is_some()
            && text(&data, "project_id").is_some();
        let missing = parents::missing_parent(conn, ctx.user_id, &copy).await?;
        let deleted = cascade::deleted_ancestor(conn, ctx.user_id, &copy, None).await?;
        if mixed || missing.is_some() || deleted.is_some() {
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
