//! `GET /sync/history?table=<t>&rowId=<id>` — the caller's change history for
//! one row, newest first. Includes the row's `cascade` entries, which explain
//! why it became deleted, alongside its `applied`/`rejected`/`ignored` ones.
//! `user_id` is always a bound parameter, so this never returns another
//! user's rows; `table` is checked against [`SYNCED_TABLES`] before it ever
//! reaches SQL, and anything else is a `400`.

use axum::extract::{FromRequestParts, Query, State};
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::PgPool;

use crate::auth::AuthUser;
use crate::schema::SYNCED_TABLES;
use crate::AppState;

/// The most rows one call returns — enough to show a row's full history in
/// practice, without an unbounded query.
const MAX_CHANGES: i64 = 200;

/// `?table=<t>&rowId=<id>`. A plain `Query<HistoryQuery>` would answer a
/// missing or malformed pair with axum's own plain-text `400`; this wraps
/// it so a bad query string gets the same `{"error": ...}` envelope as
/// every other rejection in this API.
pub struct HistoryQuery {
    table: String,
    row_id: String,
}

impl<S: Send + Sync> FromRequestParts<S> for HistoryQuery {
    type Rejection = Response;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Raw {
            table: String,
            row_id: String,
        }

        Query::<Raw>::from_request_parts(parts, state)
            .await
            .map(|Query(Raw { table, row_id })| HistoryQuery { table, row_id })
            .map_err(|_| {
                error(
                    StatusCode::BAD_REQUEST,
                    "the table and rowId query parameters are required",
                )
            })
    }
}

pub async fn history(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    query: HistoryQuery,
) -> Response {
    if !SYNCED_TABLES.contains(&query.table.as_str()) {
        return error(StatusCode::BAD_REQUEST, "unknown table");
    }

    match fetch(&state.pool, &sub, &query.table, &query.row_id).await {
        Ok(changes) => Json(json!({ "changes": changes })).into_response(),
        Err(err) => {
            tracing::error!(error = %err, "sync history: reading the change log failed");
            error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "failed to load the change history",
            )
        }
    }
}

/// One `sync_change_log` row, shaped for the query below.
#[derive(sqlx::FromRow)]
struct LogRow {
    seq: i64,
    device_id: String,
    operation: String,
    status: String,
    changed: Value,
    previous: Option<Value>,
    client_time: Option<DateTime<Utc>>,
    applied_at: DateTime<Utc>,
}

/// `user_id`'s log rows for `table`/`row_id`, newest first, at most
/// [`MAX_CHANGES`] — every status, `cascade` included.
async fn fetch(
    pool: &PgPool,
    user_id: &str,
    table: &str,
    row_id: &str,
) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<LogRow> = sqlx::query_as(
        "SELECT seq, device_id, operation, status, changed, previous, client_time, applied_at \
         FROM sync_change_log \
         WHERE user_id = $1 AND table_name = $2 AND row_id = $3 \
         ORDER BY seq DESC LIMIT $4",
    )
    .bind(user_id)
    .bind(table)
    .bind(row_id)
    .bind(MAX_CHANGES)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| {
            json!({
                "seq": row.seq,
                "deviceId": row.device_id,
                "operation": row.operation,
                "status": row.status,
                "changed": row.changed,
                "previous": row.previous,
                "clientTime": row.client_time.map(|time| time.to_rfc3339()),
                "appliedAt": row.applied_at.to_rfc3339(),
            })
        })
        .collect())
}

fn error(status: StatusCode, message: &'static str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}
