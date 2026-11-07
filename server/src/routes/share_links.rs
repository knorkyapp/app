//! `/account/share-links`: the signed-in user's links for their clients. Only
//! a sign-in token reaches these routes (`AuthUser`), never an API key or a
//! share token. See `crate::share_links`.
//!
//! A link's choices are `{"label", "sections", "show_amounts", "start_month",
//! "timezone"}`: `sections` is a list of `"working"`, `"month"` and `"goals"`,
//! at least one.
//!
//! - `GET` lists the links; `402` without the `client-share` feature.
//! - `POST` with the choices and `"client_id"` makes a new link; `400` for a
//!   bad value, `402` without the feature, `404` for a client the user does
//!   not have, `409` when the client has `MAX_PER_CLIENT` links.
//! - `PUT /{id}` with the choices changes a link, keeping its token and its
//!   client; `400`, `402`, and `404` for a link the user does not have.
//! - `DELETE /{id}` revokes; `404` when there is no such link. Allowed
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
use crate::share_links::{self, Choices, SaveError, Section, LABEL_MAX, MAX_PER_CLIENT};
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

/// The body as a JSON object.
fn object(body: &[u8]) -> Result<Value, String> {
    serde_json::from_slice::<Value>(body)
        .ok()
        .filter(Value::is_object)
        .ok_or("the body must be a JSON object".to_string())
}

fn text<'a>(body: &'a Value, name: &str) -> Result<&'a str, String> {
    body.get(name)
        .and_then(Value::as_str)
        .ok_or(format!("{name} is required"))
}

fn label(body: &Value) -> Result<String, String> {
    let label = text(body, "label")?.trim();
    if label.is_empty() {
        return Err("label must not be empty".to_string());
    }
    if label.chars().count() > LABEL_MAX {
        return Err(format!("label must be at most {LABEL_MAX} characters"));
    }
    Ok(label.to_string())
}

fn sections(body: &Value) -> Result<Vec<Section>, String> {
    let names = body
        .get("sections")
        .and_then(Value::as_array)
        .ok_or("sections must be a list".to_string())?;
    let mut sections = Vec::new();
    for name in names {
        let section = name
            .as_str()
            .and_then(Section::parse)
            .ok_or(format!("{name} is not a section"))?;
        if !sections.contains(&section) {
            sections.push(section);
        }
    }
    if sections.is_empty() {
        return Err("sections must name at least one section".to_string());
    }
    Ok(sections)
}

/// The choices in a request's body as of `now`, or what is wrong with them.
fn choices(body: &Value, now: DateTime<Utc>) -> Result<Choices, String> {
    let show_amounts = body
        .get("show_amounts")
        .and_then(Value::as_bool)
        .ok_or("show_amounts must be true or false".to_string())?;
    let (start_month, zone) = (text(body, "start_month")?, text(body, "timezone")?);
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
        label: label(body)?,
        sections: sections(body)?,
        show_amounts,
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

pub async fn create(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    body: Bytes,
) -> Response {
    let asked = object(&body).and_then(|body| {
        let client_id = text(&body, "client_id")?.to_string();
        Ok((client_id, choices(&body, Utc::now())?))
    });
    let (client_id, choices) = match asked {
        Ok(asked) => asked,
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
    match share_links::create(&state.pool, setup, &sub, &client_id, &choices).await {
        Ok(link) => Json(link).into_response(),
        Err(SaveError::Full) => error(
            StatusCode::CONFLICT,
            &format!("a client can have at most {MAX_PER_CLIENT} links"),
        ),
        Err(SaveError::Random(err)) => internal("no random bytes for a token", &err),
        Err(SaveError::Database(err)) => internal("storing the link failed", &err),
    }
}

pub async fn update(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Path(id): Path<String>,
    body: Bytes,
) -> Response {
    let choices = match object(&body).and_then(|body| choices(&body, Utc::now())) {
        Ok(choices) => choices,
        Err(message) => return error(StatusCode::BAD_REQUEST, &message),
    };
    if let Some(refused) = paid_check(&state, &sub).await {
        return refused;
    }
    let Some(setup) = set_up(&state) else {
        return not_set_up();
    };
    match share_links::update(&state.pool, setup, &sub, &id, &choices).await {
        Ok(Some(link)) => Json(link).into_response(),
        Ok(None) => error(StatusCode::NOT_FOUND, "no link with that id"),
        Err(err) => internal("storing the link failed", &err),
    }
}

pub async fn revoke(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Path(id): Path<String>,
) -> Response {
    match share_links::revoke(&state.pool, &sub, &id).await {
        Ok(true) => StatusCode::NO_CONTENT.into_response(),
        Ok(false) => error(StatusCode::NOT_FOUND, "no link with that id"),
        Err(err) => internal("revoking the link failed", &err),
    }
}
