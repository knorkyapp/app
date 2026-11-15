//! The guest's side of a project link, public like `share_view`: the caller
//! sends only the link's token, as `Authorization: Bearer knp_…`.
//!
//! - `GET /share/project`: the project's name and colour, the guest's name,
//!   and its to-dos (`crate::ops::guest`).
//! - `GET /share/project/tasks/{id}`: one listed to-do with its description
//!   and dates, for the guest's details window.
//! - `POST /share/project/tasks` with `{"title"}`: a new to-do; `400` for a
//!   bad title.
//! - `PUT /share/project/tasks/{id}/title` with `{"title"}`: a to-do's new
//!   title; `400` for a bad title.
//! - `PUT /share/project/tasks/{id}/done` with `{"done": true|false}`.
//!
//! Each answers `404` for a task that is not a to-do of the project; the
//! details, for one that is not on the guest's list.
//!
//! Every link that does not work answers the same `404`: unknown, revoked,
//! for a deleted or archived project, or of an account whose plan has no
//! `client-share`. Bad tokens are limited per address as on `/share`; a
//! working link is limited per link like a signed-in user. Every answer says
//! `Cache-Control: no-store` and `X-Robots-Tag: noindex`.

use std::net::SocketAddr;

use axum::body::Bytes;
use axum::extract::{ConnectInfo, Path, State};
use axum::http::{header, HeaderMap, HeaderName, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::ops::access::has_client_share;
use crate::ops::error::OpError;
use crate::ops::guest;
use crate::ops::limits::client_ip;
use crate::project_share_links::{self, Found};
use crate::rest::auth::bearer;
use crate::AppState;

const GONE: &str = "this link does not work";
const NOT_INDEXED: HeaderName = HeaderName::from_static("x-robots-tag");

fn answer(status: StatusCode, body: Value) -> Response {
    (
        status,
        [
            (header::CACHE_CONTROL, "no-store"),
            (NOT_INDEXED, "noindex"),
        ],
        Json(body),
    )
        .into_response()
}

fn error(status: StatusCode, message: &str) -> Response {
    answer(status, json!({ "error": message }))
}

fn gone() -> Response {
    error(StatusCode::NOT_FOUND, GONE)
}

fn too_many() -> Response {
    error(
        StatusCode::TOO_MANY_REQUESTS,
        "too many requests; slow down",
    )
}

fn internal(err: &dyn std::fmt::Display) -> Response {
    tracing::error!(error = %err, "guest page: failed");
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Could not complete that; please try again.",
    )
}

fn op_error(err: OpError) -> Response {
    match err {
        OpError::NotFound(_) => error(StatusCode::NOT_FOUND, "no such task"),
        // the owner's plan or the app's rules refused it: the guest cannot fix
        // that, so the sentence is the server's own
        OpError::Refused(sentence) | OpError::PaidPlan(sentence) => {
            error(StatusCode::CONFLICT, &sentence)
        }
        OpError::Database(err) => internal(&err),
    }
}

/// The link the headers' token opens and may use now, or the answer instead.
/// The answer is boxed: a `Response` is too large to return by value in an
/// `Err` (clippy's `result_large_err`).
async fn link(
    state: &AppState,
    peer: SocketAddr,
    headers: &HeaderMap,
) -> Result<Found, Box<Response>> {
    // an address over its limit is refused before its token is looked at
    let ip = client_ip(headers, peer, state.trust_proxy_header);
    if state.limits.address_blocked(ip) {
        return Err(Box::new(too_many()));
    }
    let found = match working_link(state, headers).await {
        Ok(found) => found,
        Err(err) => return Err(Box::new(internal(&err))),
    };
    let Some(link) = found else {
        return Err(Box::new(if state.limits.address_allowed(ip) {
            gone()
        } else {
            too_many()
        }));
    };
    if !state
        .limits
        .user_allowed(&format!("guest-link:{}", link.id))
    {
        return Err(Box::new(too_many()));
    }
    Ok(link)
}

async fn working_link(state: &AppState, headers: &HeaderMap) -> Result<Option<Found>, sqlx::Error> {
    let Some(token) = bearer(headers).filter(|t| project_share_links::looks_like_token(t)) else {
        return Ok(None);
    };
    let Some(link) = project_share_links::lookup(&state.pool, token).await? else {
        return Ok(None);
    };
    let paid = has_client_share(&state.pool, &state.default_capabilities, &link.user_id).await?;
    Ok(paid.then_some(link))
}

/// The JSON object in `body`.
fn object(body: &[u8]) -> Option<Value> {
    serde_json::from_slice::<Value>(body)
        .ok()
        .filter(Value::is_object)
}

pub async fn view(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    let link = match link(&state, peer, &headers).await {
        Ok(link) => link,
        Err(refused) => return *refused,
    };
    let view = match guest::view(&state.pool, &link).await {
        Ok(Some(view)) => view,
        Ok(None) => return gone(),
        Err(err) => return internal(&err),
    };
    if let Err(err) = project_share_links::touch(&state.pool, &link.id).await {
        // the page still shows; only the "last viewed" date lags
        tracing::warn!(error = %err, "guest page: could not note the view");
    }
    answer(StatusCode::OK, json!(view))
}

pub async fn details(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
) -> Response {
    let link = match link(&state, peer, &headers).await {
        Ok(link) => link,
        Err(refused) => return *refused,
    };
    match guest::open_project(&state.pool, &link).await {
        Ok(Some(_)) => {}
        Ok(None) => return gone(),
        Err(err) => return internal(&err),
    }
    match guest::details(&state.pool, &link, &task_id).await {
        Ok(task) => answer(StatusCode::OK, json!({ "task": task })),
        Err(err) => op_error(err),
    }
}

pub async fn add(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let link = match link(&state, peer, &headers).await {
        Ok(link) => link,
        Err(refused) => return *refused,
    };
    let Some(title) = object(&body).and_then(|b| b.get("title")?.as_str().map(str::to_string))
    else {
        return error(StatusCode::BAD_REQUEST, "title is required");
    };
    // an archived or deleted project's link does not work, for adding too
    match guest::open_project(&state.pool, &link).await {
        Ok(Some(_)) => {}
        Ok(None) => return gone(),
        Err(err) => return internal(&err),
    }
    let env = (&*state.columns, &*state.default_capabilities);
    match guest::add(&state.pool, env, &link, &title).await {
        Ok(task) => answer(StatusCode::OK, json!({ "task": task })),
        Err(OpError::Refused(sentence)) if sentence.starts_with("The title") => {
            error(StatusCode::BAD_REQUEST, &sentence)
        }
        Err(err) => op_error(err),
    }
}

pub async fn set_done(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
    body: Bytes,
) -> Response {
    let link = match link(&state, peer, &headers).await {
        Ok(link) => link,
        Err(refused) => return *refused,
    };
    let Some(done) = object(&body).and_then(|b| b.get("done")?.as_bool()) else {
        return error(StatusCode::BAD_REQUEST, "done must be true or false");
    };
    match guest::open_project(&state.pool, &link).await {
        Ok(Some(_)) => {}
        Ok(None) => return gone(),
        Err(err) => return internal(&err),
    }
    let env = (&*state.columns, &*state.default_capabilities);
    match guest::set_done(&state.pool, env, &link, &task_id, done).await {
        Ok(()) => answer(
            StatusCode::OK,
            json!({ "task": { "id": task_id, "done": done } }),
        ),
        Err(err) => op_error(err),
    }
}

pub async fn rename(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(task_id): Path<String>,
    body: Bytes,
) -> Response {
    let link = match link(&state, peer, &headers).await {
        Ok(link) => link,
        Err(refused) => return *refused,
    };
    let Some(title) = object(&body).and_then(|b| b.get("title")?.as_str().map(str::to_string))
    else {
        return error(StatusCode::BAD_REQUEST, "title is required");
    };
    match guest::open_project(&state.pool, &link).await {
        Ok(Some(_)) => {}
        Ok(None) => return gone(),
        Err(err) => return internal(&err),
    }
    let env = (&*state.columns, &*state.default_capabilities);
    match guest::rename(&state.pool, env, &link, &task_id, &title).await {
        Ok(title) => answer(
            StatusCode::OK,
            json!({ "task": { "id": task_id, "title": title } }),
        ),
        Err(OpError::Refused(sentence)) if sentence.starts_with("The title") => {
            error(StatusCode::BAD_REQUEST, &sentence)
        }
        Err(err) => op_error(err),
    }
}
