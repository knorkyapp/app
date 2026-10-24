//! `PUT /internal/accounts/{sub}/capabilities` -- how an outside service
//! sets one account's capabilities. Mounted only when
//! `CAPABILITIES_CLIENT_ID` is set; see `auth::machine` for who may call it.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::auth::machine::CapabilityWriter;
use crate::capabilities::{store, Capabilities};
use crate::AppState;

/// Longest account id the route accepts, in characters.
const MAX_SUB_CHARS: usize = 255;

pub async fn put_capabilities(
    State(state): State<AppState>,
    _writer: CapabilityWriter,
    Path(sub): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    if sub.is_empty() || sub.chars().count() > MAX_SUB_CHARS {
        return bad_request("the account id must be 1 to 255 characters");
    }
    let capabilities = match Capabilities::parse(&body) {
        Ok(capabilities) => capabilities,
        Err(message) => return bad_request(&message),
    };
    match store::save(&state.pool, &sub, &capabilities).await {
        Ok(()) => {
            tracing::info!(user = %sub, "capabilities set");
            StatusCode::NO_CONTENT.into_response()
        }
        Err(error) => {
            tracing::error!(user = %sub, %error, "storing capabilities failed");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "failed to store the capabilities" })),
            )
                .into_response()
        }
    }
}

fn bad_request(message: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "error": message }))).into_response()
}
