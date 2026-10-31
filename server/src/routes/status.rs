//! `GET /sync/status` -- whether the caller has any synced data yet, and how
//! many rows across the seventeen synced tables, and which upload protocols
//! this server takes (`minProtocol` to `protocol`). Lets the app show a
//! "nothing here yet" state before the first sync completes, without waiting
//! on PowerSync itself, and a paused app learn that it may sync again.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::Json;
use serde_json::json;
use sqlx::PgPool;

use super::upload::protocol_range;
use crate::auth::AuthUser;
use crate::schema::SYNCED_TABLES;
use crate::AppState;

pub async fn status(State(state): State<AppState>, AuthUser(sub): AuthUser) -> impl IntoResponse {
    match count_rows(&state.pool, &sub).await {
        Ok(rows) => {
            let mut body = protocol_range();
            body["hasData"] = json!(rows > 0);
            body["rows"] = json!(rows);
            Json(body).into_response()
        }
        Err(err) => {
            tracing::error!(error = %err, "sync status: counting rows failed");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "failed to load sync status" })),
            )
                .into_response()
        }
    }
}

/// The caller's total row count across the seventeen synced tables. Table names
/// come only from `SYNCED_TABLES` -- a compile-time constant, never the
/// request -- so building this query by string concatenation is safe;
/// `user_id` is still always a bound parameter.
async fn count_rows(pool: &PgPool, user_id: &str) -> Result<i64, sqlx::Error> {
    let selects: Vec<String> = SYNCED_TABLES
        .iter()
        .map(|table| format!("SELECT COUNT(*) AS cnt FROM {table} WHERE user_id = $1"))
        .collect();
    let query = format!(
        "SELECT COALESCE(SUM(cnt), 0)::BIGINT FROM ({}) AS counts",
        selects.join(" UNION ALL ")
    );

    sqlx::query_scalar(sqlx::AssertSqlSafe(query))
        .bind(user_id)
        .fetch_one(pool)
        .await
}
