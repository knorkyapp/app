//! `GET /health` — liveness, including a real database round trip. Used by
//! docker compose and by whoever is watching the service from outside.
//!
//! Every answer also carries `serverTime`, the server's clock in Unix
//! milliseconds, so the apps can tell how far their device's clock is off.
//! The app assumes the stamp sits midway through its request, so it is the
//! midpoint of the database round trip: a slow database then delays the
//! reply symmetrically around it instead of skewing the reading.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::Json;
use chrono::Utc;
use serde_json::json;

use crate::AppState;

pub async fn health(State(state): State<AppState>) -> impl IntoResponse {
    let before = Utc::now().timestamp_millis();
    let alive = sqlx::query!("SELECT 1 AS alive")
        .fetch_one(&state.pool)
        .await;
    let after = Utc::now().timestamp_millis();
    let server_time = before + (after - before) / 2;
    match alive {
        Ok(_) => (
            StatusCode::OK,
            Json(json!({ "status": "ok", "serverTime": server_time })),
        )
            .into_response(),
        Err(err) => {
            tracing::warn!(error = %err, "health check: database unreachable");
            // The clock is right even when the database is not.
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({ "status": "unavailable", "serverTime": server_time })),
            )
                .into_response()
        }
    }
}
