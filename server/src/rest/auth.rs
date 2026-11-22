//! The gate in front of `/api/v1`. The caller sends `Authorization: Bearer`
//! with an API key (`kny_…`) or a sign-in token for the sync API (what the
//! apps hold; a token for MCP is refused). Then the per-user rate limit
//! applies (`429`), before any further query, and the account's plan must
//! have the `api` feature (`402`). A read-only key may only read: anything
//! but `GET` is refused (`403`) before it reaches a handler. Missing or wrong credentials are limited per address. No key,
//! hash or header is ever logged.

use std::net::SocketAddr;

use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use serde_json::json;

use super::error::{refusal, RestError};
use crate::api_keys::{self, Lookup};
use crate::auth::oidc::AuthError;
use crate::ops::access::require_api;
use crate::ops::limits::client_ip;
use crate::AppState;

/// The verified caller's `sub`, for the handlers.
#[derive(Clone, Debug)]
pub struct RestUser(pub String);

/// Why the credentials were not taken.
enum Refused {
    Missing,
    Invalid,
    Expired,
}

impl Refused {
    fn sentence(&self) -> &'static str {
        match self {
            Refused::Missing => "missing API key",
            Refused::Invalid => "invalid API key",
            Refused::Expired => "this API key has expired",
        }
    }
}

pub async fn require_caller(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    mut request: Request,
    next: Next,
) -> Response {
    let (user, key) = match caller(&state, request.headers()).await {
        Ok(found) => found,
        Err(Err(response)) => return *response,
        Err(Ok(refused)) => {
            let ip = client_ip(request.headers(), peer, state.trust_proxy_header);
            if !state.limits.address_allowed(ip) {
                return too_many();
            }
            return refusal(StatusCode::UNAUTHORIZED, refused.sentence());
        }
    };
    // the limit first: every step after it costs a query
    if !state.limits.user_allowed(&user) {
        return too_many();
    }
    let read_only = key.as_ref().is_some_and(|key| key.read_only);
    if read_only && !matches!(*request.method(), Method::GET | Method::HEAD) {
        return refusal(StatusCode::FORBIDDEN, READ_ONLY);
    }
    if let Err(err) = require_api(&state.pool, &state.default_capabilities, &user).await {
        return RestError::from(err).into_response();
    }
    if let Some(key) = key {
        if let Err(err) = api_keys::touch(&state.pool, &key.id).await {
            // the call itself may go on; only the "last used" date lags
            tracing::warn!(error = %err, "rest: could not note the key's use");
        }
    }
    request.extensions_mut().insert(RestUser(user));
    next.run(request).await
}

/// The API key a call came with.
struct Key {
    id: String,
    read_only: bool,
}

/// Why a read-only key's write is refused.
pub const READ_ONLY: &str = "this API key is read-only; use a key that may change data";

/// The caller's `sub` and, for an API key, the key; or why not
/// (`Ok`), or an answer already made (`Err`) when the check itself failed.
/// The answer is boxed: a `Response` is too large to return by value in an
/// `Err` (clippy's `result_large_err`).
async fn caller(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<(String, Option<Key>), Result<Refused, Box<Response>>> {
    let Some(token) = bearer(headers) else {
        return Err(Ok(Refused::Missing));
    };
    if api_keys::looks_like_key(token) {
        return match api_keys::lookup(&state.pool, token, Utc::now()).await {
            Ok(Lookup::Valid {
                user_id,
                id,
                read_only,
            }) => Ok((user_id, Some(Key { id, read_only }))),
            Ok(Lookup::Expired) => Err(Ok(Refused::Expired)),
            Ok(Lookup::Unknown) => Err(Ok(Refused::Invalid)),
            Err(err) => Err(Err(Box::new(RestError::Op(err.into()).into_response()))),
        };
    }
    match state.verifier.verify(token).await {
        Ok(sub) => Ok((sub, None)),
        Err(AuthError::Upstream(reason)) => {
            tracing::error!(reason = %reason, "rest: could not verify the token");
            Err(Err(Box::new(
                (
                    StatusCode::SERVICE_UNAVAILABLE,
                    [(header::RETRY_AFTER, "30")],
                    Json(json!({"error": "could not verify the token; try again shortly"})),
                )
                    .into_response(),
            )))
        }
        Err(_) => Err(Ok(Refused::Invalid)),
    }
}

/// The bearer credential, without surrounding spaces; `None` when there is
/// none.
pub fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.trim().split_once(' ')?;
    let token = token.trim();
    (scheme.eq_ignore_ascii_case("bearer") && !token.is_empty()).then_some(token)
}

fn too_many() -> Response {
    refusal(
        StatusCode::TOO_MANY_REQUESTS,
        "too many requests; slow down",
    )
}
