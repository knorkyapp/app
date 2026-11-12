//! `/account/project-share-links`: the signed-in user's links for guests of
//! their projects. Only a sign-in token reaches these routes (`AuthUser`). See
//! `crate::project_share_links`. They need the same `client-share` feature as
//! client links.
//!
//! - `GET` lists the links; `402` without the feature.
//! - `POST` with `{"project_id", "guest_name", "field_label"}` makes a link.
//!   `field_label` names the project's "Author" task field, in the owner's
//!   language, when the link is the first to need one. `400` for a bad value,
//!   `402` without the feature, `404` for a project the user does not have,
//!   `409` when the project has `MAX_PER_PROJECT` links.
//! - `DELETE /{id}` revokes; `404` when there is no such link. Allowed
//!   without the feature, so a user who stops paying can still clean up.
//!
//! `503` where the server cannot make links, as for client links.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::auth::AuthUser;
use crate::capabilities::enforce::NEEDS_PAID_PLAN;
use crate::ops::access::has_client_share;
use crate::ops::error::OpError;
use crate::project_share_links::{self, SaveError, Setup, MAX_PER_PROJECT, NAME_MAX};
use crate::AppState;

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn internal(what: &str, err: &dyn std::fmt::Display) -> Response {
    tracing::error!(error = %err, "project share links: {what}");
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
fn set_up(state: &AppState) -> Option<Setup<'_>> {
    let origin = state.cors_allowed_origins.first()?;
    Some(Setup {
        sealer: state.sealer.as_deref()?,
        web_app_origin: origin.as_str(),
        columns: &state.columns,
        default: &state.default_capabilities,
    })
}

fn not_set_up() -> Response {
    error(
        StatusCode::SERVICE_UNAVAILABLE,
        "this server is not set up for share links",
    )
}

/// `name` in the body, trimmed, 1 to `NAME_MAX` characters.
fn name(body: &Value, name: &str) -> Result<String, String> {
    let value = body
        .get(name)
        .and_then(Value::as_str)
        .ok_or(format!("{name} is required"))?
        .trim();
    if value.is_empty() {
        return Err(format!("{name} must not be empty"));
    }
    if value.chars().count() > NAME_MAX {
        return Err(format!("{name} must be at most {NAME_MAX} characters"));
    }
    Ok(value.to_string())
}

/// The project, guest name and field label a request asks for.
fn asked(body: &[u8]) -> Result<(String, String, String), String> {
    let body = serde_json::from_slice::<Value>(body)
        .ok()
        .filter(Value::is_object)
        .ok_or("the body must be a JSON object".to_string())?;
    let project_id = body
        .get("project_id")
        .and_then(Value::as_str)
        .ok_or("project_id is required".to_string())?
        .to_string();
    Ok((
        project_id,
        name(&body, "guest_name")?,
        name(&body, "field_label")?,
    ))
}

pub async fn list(State(state): State<AppState>, AuthUser(sub): AuthUser) -> Response {
    if let Some(refused) = paid_check(&state, &sub).await {
        return refused;
    }
    let Some(setup) = set_up(&state) else {
        return not_set_up();
    };
    let keys = (setup.sealer, setup.web_app_origin);
    match project_share_links::list(&state.pool, keys, &sub).await {
        Ok(links) => Json(json!({ "links": links })).into_response(),
        Err(err) => internal("listing the links failed", &err),
    }
}

pub async fn create(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    body: Bytes,
) -> Response {
    let (project_id, guest_name, field_label) = match asked(&body) {
        Ok(asked) => asked,
        Err(message) => return error(StatusCode::BAD_REQUEST, &message),
    };
    if let Some(refused) = paid_check(&state, &sub).await {
        return refused;
    }
    let Some(setup) = set_up(&state) else {
        return not_set_up();
    };
    let made = project_share_links::create(
        &state.pool,
        &setup,
        &sub,
        &project_id,
        &guest_name,
        &field_label,
    )
    .await;
    match made {
        Ok(link) => Json(link).into_response(),
        Err(SaveError::Full) => error(
            StatusCode::CONFLICT,
            &format!("a project can have at most {MAX_PER_PROJECT} links"),
        ),
        Err(SaveError::Random(err)) => internal("no random bytes for a token", &err),
        Err(SaveError::Op(OpError::NotFound(_))) => {
            error(StatusCode::NOT_FOUND, "no project with that id")
        }
        Err(SaveError::Op(OpError::PaidPlan(sentence))) => {
            error(StatusCode::PAYMENT_REQUIRED, &sentence)
        }
        Err(SaveError::Op(OpError::Refused(sentence))) => error(StatusCode::CONFLICT, &sentence),
        Err(SaveError::Op(OpError::Database(err))) => internal("storing the link failed", &err),
    }
}

pub async fn revoke(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Path(id): Path<String>,
) -> Response {
    match project_share_links::revoke(&state.pool, &sub, &id).await {
        Ok(true) => StatusCode::NO_CONTENT.into_response(),
        Ok(false) => error(StatusCode::NOT_FOUND, "no link with that id"),
        Err(err) => internal("revoking the link failed", &err),
    }
}
