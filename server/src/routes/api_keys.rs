//! `/account/api-keys`: the signed-in user's API keys. Only a sign-in token
//! reaches these routes (`AuthUser`), never an API key, so a leaked key
//! cannot make or remove keys.
//!
//! - `GET` lists the keys (never a key or its hash) and the API's address;
//!   `402` without the `api` feature.
//! - `POST {"name", "expires_in_days": 30 | 90 | 365 | null, "read_only"}`
//!   (`read_only` optional, false when left out) makes one and
//!   answers its row with the key itself, the only time it is shown; `400`
//!   for a bad name or lifetime, `402` without the feature, `409` at the
//!   limit of 25.
//! - `DELETE /{id}` revokes; `404` for an id the user has no key by. Allowed
//!   without the feature, so a user who stops paying can still clean up.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::api_keys::{self, CreateError, EXPIRY_CHOICES, MAX_KEYS, MAX_NAME_CHARS};
use crate::auth::AuthUser;
use crate::ops::access::require_api;
use crate::ops::error::OpError;
use crate::AppState;

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn internal(what: &str, err: &dyn std::fmt::Display) -> Response {
    tracing::error!(error = %err, "api keys: {what}");
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Could not complete that; please try again.",
    )
}

/// `None` when the caller may make keys; otherwise the answer.
async fn paid_check(state: &AppState, user: &str) -> Option<Response> {
    match require_api(&state.pool, &state.default_capabilities, user).await {
        Ok(()) => None,
        Err(OpError::PaidPlan(sentence)) => Some(error(StatusCode::PAYMENT_REQUIRED, &sentence)),
        Err(err) => Some(internal("checking the plan failed", &err.sentence())),
    }
}

pub async fn list(State(state): State<AppState>, AuthUser(sub): AuthUser) -> Response {
    if let Some(refused) = paid_check(&state, &sub).await {
        return refused;
    }
    match api_keys::list(&state.pool, &sub).await {
        Ok(keys) => {
            let mut answer = json!({ "keys": keys });
            if let Some(url) = &state.rest_api_url {
                answer["api_url"] = json!(url);
            }
            Json(answer).into_response()
        }
        Err(err) => internal("listing the keys failed", &err),
    }
}

/// What a new key is to be.
#[derive(Debug, PartialEq)]
struct NewKey {
    name: String,
    days: Option<i64>,
    read_only: bool,
}

/// The new key's name, lifetime and reach, or what is wrong with the body.
fn new_key(body: &[u8]) -> Result<NewKey, String> {
    let body: Value =
        serde_json::from_slice(body).map_err(|_| "the body must be a JSON object".to_string())?;
    let name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or("name is required")?;
    if name.is_empty() || name.chars().count() > MAX_NAME_CHARS {
        return Err(format!("name must be 1 to {MAX_NAME_CHARS} characters"));
    }
    let days = match body.get("expires_in_days") {
        Some(Value::Null) => None,
        Some(days) => Some(
            days.as_i64()
                .filter(|d| EXPIRY_CHOICES.contains(d))
                .ok_or("expires_in_days must be 30, 90, 365 or null")?,
        ),
        None => return Err("expires_in_days must be 30, 90, 365 or null".to_string()),
    };
    let read_only = match body.get("read_only") {
        None => false,
        Some(flag) => flag.as_bool().ok_or("read_only must be true or false")?,
    };
    Ok(NewKey {
        name: name.to_string(),
        days,
        read_only,
    })
}

pub async fn create(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    body: Bytes,
) -> Response {
    let NewKey {
        name,
        days,
        read_only,
    } = match new_key(&body) {
        Ok(parsed) => parsed,
        Err(message) => return error(StatusCode::BAD_REQUEST, &message),
    };
    if let Some(refused) = paid_check(&state, &sub).await {
        return refused;
    }
    match api_keys::create(&state.pool, &sub, &name, days, read_only).await {
        Ok(created) => Json(created).into_response(),
        Err(CreateError::TooMany) => error(
            StatusCode::CONFLICT,
            &format!("you already have {MAX_KEYS} API keys; revoke one first"),
        ),
        Err(CreateError::Random(err)) => internal("no random bytes for a key", &err),
        Err(CreateError::Database(err)) => internal("storing the key failed", &err),
    }
}

pub async fn revoke(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Path(id): Path<String>,
) -> Response {
    match api_keys::revoke(&state.pool, &sub, &id).await {
        Ok(true) => StatusCode::NO_CONTENT.into_response(),
        Ok(false) => error(StatusCode::NOT_FOUND, "no API key with that id"),
        Err(err) => internal("revoking the key failed", &err),
    }
}
