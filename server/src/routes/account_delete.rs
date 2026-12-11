//! `DELETE /account` — deletes the caller's whole account: everything
//! `DELETE /sync/data` deletes, plus what that keeps (integration keys, API
//! keys, the account's capabilities), and then the user in Logto, so the
//! sign-in is gone too.
//!
//! Mounted only when the Logto Management API is configured
//! (`LOGTO_ADMIN_CLIENT_ID`); `GET /account` says so in `canDeleteAccount`.
//!
//! The request must carry `{"confirm": "delete my account"}`.
//!
//! The data goes first, in one transaction, then the Logto user. Should Logto
//! fail, the data is already gone and the answer is `502`: the same request
//! again finishes the job, since the sign-in still works until Logto deletes
//! the user, and a user Logto no longer knows counts as deleted.
//!
//! Answers `200 {"deleted": <synced rows>}`, `400` without the confirmation,
//! `401` without a valid token, `500` when the database fails (nothing is
//! deleted), `502` when Logto fails (the data is deleted, the sign-in not).

use axum::body::Bytes;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use sqlx::PgPool;

use crate::auth::AuthUser;
use crate::routes::account_data::delete_synced_data;
use crate::AppState;

/// What the body's `confirm` must say.
pub const CONFIRM: &str = "delete my account";

pub async fn delete_account(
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
        return error(
            StatusCode::BAD_REQUEST,
            &format!("the body must be {{\"confirm\": \"{CONFIRM}\"}}"),
        );
    }
    // Mounted only with it; a missing one is a wiring mistake, not the user's.
    let Some(logto) = state.logto_admin.as_ref() else {
        return error(StatusCode::NOT_FOUND, "deleting accounts is not set up");
    };
    let deleted = match delete_everything(&state.pool, &sub).await {
        Ok(deleted) => deleted,
        Err(err) => {
            tracing::error!(error = %err, "deleting an account's data failed");
            return error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "failed to delete the data",
            );
        }
    };
    if let Err(err) = logto.delete_user(&sub).await {
        tracing::error!(error = %err, "deleting a user from Logto failed; the data is gone");
        return error(StatusCode::BAD_GATEWAY, "failed to delete the sign-in");
    }
    tracing::info!(deleted, "deleted an account");
    Json(json!({ "deleted": deleted })).into_response()
}

/// Every row the server keeps for `user_id`, in one transaction. Returns the
/// number of synced rows deleted.
async fn delete_everything(pool: &PgPool, user_id: &str) -> Result<u64, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let deleted = delete_synced_data(&mut tx, user_id).await?;
    for statement in [
        "DELETE FROM integration_keys WHERE user_id = $1",
        "DELETE FROM api_keys WHERE user_id = $1",
        "DELETE FROM account_capabilities WHERE user_id = $1",
    ] {
        sqlx::query(statement)
            .bind(user_id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(deleted)
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}
