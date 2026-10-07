//! Linear for the web app. A browser has no OS keychain, so the user's
//! Linear API key is stored here, sealed (`sealed.rs`), and Linear is called
//! from here. The key never travels back to any client.
//!
//! - `GET /integrations/linear`: `{"available", "connected"}` — whether this
//!   server can store keys at all, and whether the caller has one stored.
//! - `PUT /integrations/linear/key` `{"key"}`: checks the key with Linear,
//!   then stores it. `{"name"}` of the Linear user on success.
//! - `DELETE /integrations/linear/key`: forgets it. Idempotent.
//! - `POST /integrations/linear/graphql` `{"query", "variables"}`: forwards
//!   one GraphQL request with the stored key. Linear's answer comes back
//!   wrapped — `{"status", "rateLimitReset", "body"}` — so a `401` from Linear
//!   (a revoked key) is never mistaken for this API refusing the sign-in.
//!   Queries only (`graphql_guard`), and a few at a time per user
//!   (`user_slots`).

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use zeroize::Zeroizing;

use crate::auth::AuthUser;
use crate::integration_keys;
use crate::routes::graphql_guard::is_read_only;
use crate::sealed::KeySealer;
use crate::AppState;

const LINEAR: &str = "linear";
/// Longer than any Linear key; a bound on what is sent on to Linear.
const MAX_KEY_LEN: usize = 512;
/// The header Linear names the end of the rate-limit window in.
const RATE_LIMIT_RESET: &str = "x-ratelimit-requests-reset";

#[derive(Deserialize)]
pub struct KeyBody {
    key: String,
}

#[derive(Deserialize)]
pub struct GraphqlBody {
    query: String,
    #[serde(default)]
    variables: Option<Value>,
}

pub async fn status(State(state): State<AppState>, AuthUser(sub): AuthUser) -> Response {
    if state.sealer.is_none() {
        return Json(json!({ "available": false, "connected": false })).into_response();
    }
    match integration_keys::load(&state.pool, &sub, LINEAR).await {
        Ok(stored) => {
            Json(json!({ "available": true, "connected": stored.is_some() })).into_response()
        }
        Err(err) => internal("loading the Linear key failed", &err),
    }
}

pub async fn put_key(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Json(body): Json<KeyBody>,
) -> Response {
    let Some(sealer) = state.sealer.as_deref() else {
        return unavailable();
    };
    let key = body.key.trim();
    if key.is_empty() || key.len() > MAX_KEY_LEN {
        return error(
            StatusCode::BAD_REQUEST,
            "the Linear key is empty or too long",
        );
    }
    // it goes into a header: a line break or the like is a typo, not a key
    if !key.chars().all(|c| c.is_ascii_graphic()) {
        return error(
            StatusCode::BAD_REQUEST,
            "the Linear key holds characters a key never has",
        );
    }
    let answer = match forward(&state, key, &json!({ "query": "{ viewer { id name } }" })).await {
        Ok(answer) => answer,
        Err(response) => return *response,
    };
    if answer.status == 401 || answer.status == 403 {
        return error(StatusCode::BAD_REQUEST, "Linear rejected the key");
    }
    let name = answer
        .body
        .pointer("/data/viewer/name")
        .and_then(Value::as_str);
    let Some(name) = name else {
        let message = answer
            .body
            .pointer("/errors/0/message")
            .and_then(Value::as_str)
            .unwrap_or("unexpected answer from Linear");
        return error(StatusCode::BAD_GATEWAY, message);
    };
    let sealed = sealer.seal(&sub, LINEAR, key);
    if let Err(err) = integration_keys::store(&state.pool, &sub, LINEAR, &sealed).await {
        return internal("storing the Linear key failed", &err);
    }
    tracing::info!(user = %sub, "Linear key stored");
    Json(json!({ "name": name })).into_response()
}

pub async fn delete_key(State(state): State<AppState>, AuthUser(sub): AuthUser) -> Response {
    if state.sealer.is_none() {
        return unavailable();
    }
    match integration_keys::delete(&state.pool, &sub, LINEAR).await {
        Ok(()) => {
            tracing::info!(user = %sub, "Linear key deleted");
            StatusCode::NO_CONTENT.into_response()
        }
        Err(err) => internal("deleting the Linear key failed", &err),
    }
}

pub async fn graphql(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Json(body): Json<GraphqlBody>,
) -> Response {
    let Some(sealer) = state.sealer.as_deref() else {
        return unavailable();
    };
    if !is_read_only(&body.query) {
        tracing::warn!(user = %sub, "refused a Linear request that is not a query");
        return error(
            StatusCode::FORBIDDEN,
            "only queries are forwarded to Linear",
        );
    }
    let Some(_slot) = state.linear_slots.take(&sub) else {
        return error(
            StatusCode::TOO_MANY_REQUESTS,
            "too many Linear requests at once",
        );
    };
    let key = match stored_key(&state, sealer, &sub).await {
        Ok(key) => key,
        Err(response) => return *response,
    };
    let request = json!({ "query": body.query, "variables": body.variables });
    match forward(&state, &key, &request).await {
        Ok(answer) => Json(json!({
            "status": answer.status,
            "rateLimitReset": answer.rate_limit_reset,
            "body": answer.body,
        }))
        .into_response(),
        Err(response) => *response,
    }
}

/// The caller's key, opened; or the answer that says why there is none.
/// The answer is boxed: a `Response` is too large to return by value in an
/// `Err` (clippy's `result_large_err`).
async fn stored_key(
    state: &AppState,
    sealer: &KeySealer,
    sub: &str,
) -> Result<Zeroizing<String>, Box<Response>> {
    let sealed = match integration_keys::load(&state.pool, sub, LINEAR).await {
        Ok(Some(sealed)) => sealed,
        Ok(None) => {
            return Err(Box::new(error(
                StatusCode::NOT_FOUND,
                "no Linear key is stored",
            )))
        }
        Err(err) => return Err(Box::new(internal("loading the Linear key failed", &err))),
    };
    sealer.open(sub, LINEAR, &sealed).map_err(|_| {
        // INTEGRATION_KEY_SECRET changed since it was stored: only the user
        // can help, by entering the key again
        tracing::warn!("a stored Linear key no longer opens");
        Box::new(error(
            StatusCode::NOT_FOUND,
            "the stored Linear key can no longer be read; enter it again",
        ))
    })
}

struct LinearAnswer {
    status: u16,
    rate_limit_reset: Option<String>,
    body: Value,
}

/// One request to Linear with `key`. Linear's own failures come back as an
/// answer; only not reaching Linear at all is an error, a `502` (boxed, as in
/// `stored_key`).
async fn forward(
    state: &AppState,
    key: &str,
    request: &Value,
) -> Result<LinearAnswer, Box<Response>> {
    let response = state
        .http
        .post(&state.linear_api_url)
        // no "Bearer": Linear refuses a prefixed personal API key
        .header("Authorization", key)
        .json(request)
        .send()
        .await
        .map_err(|err| {
            // never the request itself: it carries the key
            tracing::warn!(error = %err.without_url(), "Linear could not be reached");
            Box::new(error(
                StatusCode::BAD_GATEWAY,
                "Linear could not be reached",
            ))
        })?;
    let status = response.status().as_u16();
    let rate_limit_reset = response
        .headers()
        .get(RATE_LIMIT_RESET)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    // an answer that is not JSON (a proxy's error page) is passed on as null
    let body = response.json::<Value>().await.unwrap_or(Value::Null);
    Ok(LinearAnswer {
        status,
        rate_limit_reset,
        body,
    })
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn unavailable() -> Response {
    error(
        StatusCode::SERVICE_UNAVAILABLE,
        "this server cannot store integration keys",
    )
}

fn internal(what: &str, err: &sqlx::Error) -> Response {
    tracing::error!(error = %err, "{what}");
    error(StatusCode::INTERNAL_SERVER_ERROR, what)
}
