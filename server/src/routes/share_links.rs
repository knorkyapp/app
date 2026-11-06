//! `/account/share-links`: the signed-in user's links for their clients. Only
//! a sign-in token reaches these routes (`AuthUser`), never an API key or a
//! share token. See `crate::share_links`.
//!
//! - `GET` lists the links; `402` without the `client-share` feature.
//! - `PUT /{client_id}` with `{"show_amounts", "show_goals", "start_month",
//!   "timezone"}` makes the client's link or changes its choices, keeping its
//!   token; `400` for a bad value, `402` without the feature, `404` for a
//!   client the user does not have.
//! - `DELETE /{client_id}` revokes; `404` when there is no link. Allowed
//!   without the feature, so a user who stops paying can still clean up.
//!
//! `503` where the server cannot make links: without `INTEGRATION_KEY_SECRET`
//! to seal tokens, or without `CORS_ALLOWED_ORIGINS` to name the web app that
//! shows the page (its first origin).

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{DateTime, Datelike, Utc};
use serde_json::{json, Value};

use crate::auth::AuthUser;
use crate::capabilities::enforce::NEEDS_PAID_PLAN;
use crate::ops::access::has_client_share;
use crate::ops::earnings::month_start;
use crate::ops::reads;
use crate::ops::totals::timezone;
use crate::sealed::KeySealer;
use crate::share_links::{self, Choices, SaveError};
use crate::AppState;

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn internal(what: &str, err: &dyn std::fmt::Display) -> Response {
    tracing::error!(error = %err, "share links: {what}");
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Could not complete that; please try again.",
    )
}

/// `None` when the caller's plan has the feature; otherwise the answer.
async fn paid_check(state: &AppState, user: &str) -> Option<Response> {
    match has_client_share(&state.pool, &state.default_capabilities, user).await {
        Ok(true) => None,
        Ok(false) => Some(error(StatusCode::PAYMENT_REQUIRED, NEEDS_PAID_PLAN)),
        Err(err) => Some(internal("checking the plan failed", &err)),
    }
}

/// What links need from this server's setup, when it has them.
fn set_up(state: &AppState) -> Option<(&KeySealer, &str)> {
    let origin = state.cors_allowed_origins.first()?;
    Some((state.sealer.as_deref()?, origin.as_str()))
}

fn not_set_up() -> Response {
    error(
        StatusCode::SERVICE_UNAVAILABLE,
        "this server is not set up for share links",
    )
}

/// The choices in a request's body as of `now`, or what is wrong with them.
fn choices(body: &[u8], now: DateTime<Utc>) -> Result<Choices, String> {
    let body: Value =
        serde_json::from_slice(body).map_err(|_| "the body must be a JSON object".to_string())?;
    let flag = |name: &str| {
        body.get(name)
            .and_then(Value::as_bool)
            .ok_or(format!("{name} must be true or false"))
    };
    let text = |name: &str| {
        body.get(name)
            .and_then(Value::as_str)
            .ok_or(format!("{name} is required"))
    };
    let (show_amounts, show_goals) = (flag("show_amounts")?, flag("show_goals")?);
    let (start_month, zone) = (text("start_month")?, text("timezone")?);
    let tz = timezone(zone).map_err(|err| err.sentence())?;
    let start = month_start("start_month", start_month).map_err(|err| err.sentence())?;
    let this_month = now
        .with_timezone(&tz)
        .date_naive()
        .with_day(1)
        .expect("a first day");
    if start > this_month {
        return Err("start_month must not be in the future".to_string());
    }
    Ok(Choices {
        show_amounts,
        show_goals,
        start_month: start_month.to_string(),
        timezone: zone.to_string(),
    })
}

pub async fn list(State(state): State<AppState>, AuthUser(sub): AuthUser) -> Response {
    if let Some(refused) = paid_check(&state, &sub).await {
        return refused;
    }
    let Some(setup) = set_up(&state) else {
        return not_set_up();
    };
    match share_links::list(&state.pool, setup, &sub).await {
        Ok(links) => Json(json!({ "links": links })).into_response(),
        Err(err) => internal("listing the links failed", &err),
    }
}

pub async fn save(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Path(client_id): Path<String>,
    body: Bytes,
) -> Response {
    let choices = match choices(&body, Utc::now()) {
        Ok(choices) => choices,
        Err(message) => return error(StatusCode::BAD_REQUEST, &message),
    };
    if let Some(refused) = paid_check(&state, &sub).await {
        return refused;
    }
    let Some(setup) = set_up(&state) else {
        return not_set_up();
    };
    match reads::client(&state.pool, &sub, &client_id).await {
        Ok(Some(_)) => {}
        Ok(None) => return error(StatusCode::NOT_FOUND, "no client with that id"),
        Err(err) => return internal("reading the client failed", &err),
    }
    match share_links::save(&state.pool, setup, &sub, &client_id, &choices).await {
        Ok(link) => Json(link).into_response(),
        Err(SaveError::Random(err)) => internal("no random bytes for a token", &err),
        Err(SaveError::Database(err)) => internal("storing the link failed", &err),
    }
}

pub async fn revoke(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Path(client_id): Path<String>,
) -> Response {
    match share_links::revoke(&state.pool, &sub, &client_id).await {
        Ok(true) => StatusCode::NO_CONTENT.into_response(),
        Ok(false) => error(StatusCode::NOT_FOUND, "no link for that client"),
        Err(err) => internal("revoking the link failed", &err),
    }
}
