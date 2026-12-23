//! `DELETE /sync/data` — deletes all of the caller's synced data: every row of
//! theirs in every synced table, and their change history. Nothing of another
//! user's is touched; `user_id` is always a bound parameter.
//!
//! The deletes reach the caller's devices through PowerSync like any other
//! change, so the data goes from every device. A device that still had
//! changes waiting to upload sends them afterwards: an edit of a row that is
//! gone is refused, as it is for any deleted row; a new row is kept. The app
//! refuses to start this while its own device has changes waiting.
//!
//! The request must carry `{"confirm": "delete all my data"}` — a request that
//! deletes an account's data is never one a stray or replayed call can make.
//! Share links (`share_links`, `project_share_links`) go too: they would show
//! the deleted data.
//! Integration keys (`integration_keys`) and the account's capabilities
//! (`account_capabilities`) are not synced data and stay.
//!
//! Answers `200 {"deleted": <rows>}`, `400` without the confirmation, `401`
//! without a valid token, `500` when the database fails (nothing is deleted:
//! it is one transaction).

use axum::body::Bytes;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use sqlx::PgPool;

use crate::auth::AuthUser;
use crate::schema::SYNCED_TABLES;
use crate::AppState;

/// What the body's `confirm` must say.
pub const CONFIRM: &str = "delete all my data";

pub async fn delete_all(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    body: Bytes,
) -> Response {
    let confirmed = serde_json::from_slice::<Value>(&body)
        .ok()
        .and_then(|v| {
            v.get("confirm")
                .and_then(Value::as_str)
                .map(|c| c == CONFIRM)
        })
        .unwrap_or(false);
    if !confirmed {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("the body must be {{\"confirm\": \"{CONFIRM}\"}}") })),
        )
            .into_response();
    }
    match delete_rows(&state.pool, &sub).await {
        Ok(deleted) => {
            tracing::info!(deleted, "deleted all of a user's synced data");
            Json(json!({ "deleted": deleted })).into_response()
        }
        Err(err) => {
            tracing::error!(error = %err, "deleting a user's data failed");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "failed to delete the data" })),
            )
                .into_response()
        }
    }
}

/// Deletes `user_id`'s rows from every synced table and their change log, in
/// one transaction. Returns the number of synced rows deleted. Table names
/// come only from `SYNCED_TABLES`, a compile-time constant, so building the
/// statements by formatting them in is safe.
async fn delete_rows(pool: &PgPool, user_id: &str) -> Result<u64, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let deleted = delete_synced_data(&mut tx, user_id).await?;
    tx.commit().await?;
    Ok(deleted)
}

/// The deletes of [`delete_rows`], inside the caller's transaction: also the
/// first part of deleting a whole account (`routes::account_delete`).
pub async fn delete_synced_data(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    user_id: &str,
) -> Result<u64, sqlx::Error> {
    let mut deleted = 0;
    for table in SYNCED_TABLES {
        let statement = format!("DELETE FROM {table} WHERE user_id = $1");
        deleted += sqlx::query(sqlx::AssertSqlSafe(statement))
            .bind(user_id)
            .execute(&mut **tx)
            .await?
            .rows_affected();
    }
    sqlx::query("DELETE FROM sync_change_log WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    // A link shows this data; it goes with it, and is not counted as synced.
    sqlx::query("DELETE FROM share_links WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    sqlx::query("DELETE FROM project_share_links WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    sqlx::query("DELETE FROM timer_leases WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    // Server-only bookkeeping for the caller's task numbers.
    sqlx::query("DELETE FROM task_number_counters WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    Ok(deleted)
}
