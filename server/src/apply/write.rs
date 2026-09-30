//! The only SQL that changes a mirrored table on an upload: the `FOR UPDATE`
//! read of the caller's current row, and the insert, patch or delete of the
//! supplied columns. Never a whole row — a stale device cannot blank a column
//! it did not send.
//!
//! Table and column names come from a [`ValidOp`], i.e. from the schema read
//! at startup, never from the request; every value is a bound parameter.

use serde_json::{Map, Value};
use sqlx::postgres::PgArguments;
use sqlx::query::Query;
use sqlx::{AssertSqlSafe, PgConnection, Postgres};

use super::validate::{OpKind, TypedValue, ValidOp};

/// The caller's stored row as JSON, without `user_id` and
/// `server_updated_at` — the same surface an op can name.
pub type CurrentRow = Map<String, Value>;

/// What a write did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteOutcome {
    Written,
    /// PATCH or DELETE of an id no user has.
    NoSuchRow,
    /// The id belongs to another user; nothing was written.
    OwnedByAnotherUser,
}

/// Reads and locks the caller's current row, if there is one. Another
/// user's row with this id reads as `None`.
pub async fn lock_current(
    conn: &mut PgConnection,
    user_id: &str,
    op: &ValidOp,
) -> Result<Option<CurrentRow>, sqlx::Error> {
    let sql = format!(
        "SELECT to_jsonb(t) - 'user_id' - 'server_updated_at' FROM {} t \
         WHERE id = $1 AND user_id = $2 FOR UPDATE",
        quote(op.table)
    );
    let row: Option<Value> = sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(&op.id)
        .bind(user_id)
        .fetch_optional(&mut *conn)
        .await?;
    Ok(row.and_then(|value| match value {
        Value::Object(map) => Some(map),
        _ => None,
    }))
}

/// Writes `op`. `found` is whether [`lock_current`] found the caller's row:
/// a PATCH or DELETE without one cannot change anything, so it skips
/// straight to telling "another user's" from "nobody's".
pub async fn write(
    conn: &mut PgConnection,
    user_id: &str,
    op: &ValidOp,
    found: bool,
) -> Result<WriteOutcome, sqlx::Error> {
    let affected = match op.kind {
        OpKind::Put => upsert(conn, user_id, op).await?,
        OpKind::Patch | OpKind::Delete if !found => 0,
        OpKind::Patch => patch(conn, user_id, op).await?,
        OpKind::Delete => delete(conn, user_id, op).await?,
    };
    if affected > 0 {
        return Ok(WriteOutcome::Written);
    }
    // A PUT always inserts or conflicts on `id`; zero rows means the
    // conflicting row failed the `user_id` guard.
    if op.kind == OpKind::Put || id_exists(conn, op).await? {
        Ok(WriteOutcome::OwnedByAnotherUser)
    } else {
        Ok(WriteOutcome::NoSuchRow)
    }
}

/// `INSERT … ON CONFLICT (id) DO UPDATE SET <supplied columns only>`,
/// guarded so another user's row is never overwritten.
async fn upsert(conn: &mut PgConnection, user_id: &str, op: &ValidOp) -> Result<u64, sqlx::Error> {
    let table = quote(op.table);
    let names: Vec<String> = op.values.iter().map(|(column, _)| quote(column)).collect();
    let insert_columns: String = ["id".to_string(), "user_id".to_string()]
        .into_iter()
        .chain(names.iter().cloned())
        .collect::<Vec<_>>()
        .join(", ");
    let placeholders: String = (1..=names.len() + 2)
        .map(|n| format!("${n}"))
        .collect::<Vec<_>>()
        .join(", ");
    let updates: String = names
        .iter()
        .map(|name| format!("{name} = EXCLUDED.{name}, "))
        .collect();
    let sql = format!(
        "INSERT INTO {table} ({insert_columns}) VALUES ({placeholders}) \
         ON CONFLICT (id) DO UPDATE SET {updates}server_updated_at = now() \
         WHERE {table}.user_id = $2"
    );

    let query = sqlx::query(AssertSqlSafe(sql)).bind(&op.id).bind(user_id);
    let result = bind_values(query, &op.values).execute(&mut *conn).await?;
    Ok(result.rows_affected())
}

/// `UPDATE … SET <supplied columns only>` on the caller's own row.
async fn patch(conn: &mut PgConnection, user_id: &str, op: &ValidOp) -> Result<u64, sqlx::Error> {
    let assignments: String = op
        .values
        .iter()
        .enumerate()
        .map(|(n, (column, _))| format!("{} = ${}, ", quote(column), n + 3))
        .collect();
    let sql = format!(
        "UPDATE {} SET {assignments}server_updated_at = now() WHERE id = $1 AND user_id = $2",
        quote(op.table)
    );

    let query = sqlx::query(AssertSqlSafe(sql)).bind(&op.id).bind(user_id);
    let result = bind_values(query, &op.values).execute(&mut *conn).await?;
    Ok(result.rows_affected())
}

async fn delete(conn: &mut PgConnection, user_id: &str, op: &ValidOp) -> Result<u64, sqlx::Error> {
    let sql = format!(
        "DELETE FROM {} WHERE id = $1 AND user_id = $2",
        quote(op.table)
    );
    let result = sqlx::query(AssertSqlSafe(sql))
        .bind(&op.id)
        .bind(user_id)
        .execute(&mut *conn)
        .await?;
    Ok(result.rows_affected())
}

/// Whether any user has a row with this id.
async fn id_exists(conn: &mut PgConnection, op: &ValidOp) -> Result<bool, sqlx::Error> {
    let sql = format!(
        "SELECT EXISTS (SELECT 1 FROM {} WHERE id = $1)",
        quote(op.table)
    );
    sqlx::query_scalar(AssertSqlSafe(sql))
        .bind(&op.id)
        .fetch_one(&mut *conn)
        .await
}

fn bind_values<'q>(
    query: Query<'q, Postgres, PgArguments>,
    values: &[(String, TypedValue)],
) -> Query<'q, Postgres, PgArguments> {
    values.iter().fold(query, |query, (_, value)| match value {
        TypedValue::Text(text) => query.bind(text.clone()),
        TypedValue::Integer(integer) => query.bind(*integer),
        TypedValue::Real(real) => query.bind(*real),
    })
}

/// A schema identifier, double-quoted. The names are already the schema's
/// own (see [`ValidOp`]); quoting keeps that true even for a column whose
/// name happens to be a keyword.
fn quote(identifier: &str) -> String {
    format!("\"{identifier}\"")
}
