//! `AuthUser` — an axum extractor that verifies the caller's Logto access
//! token before a handler runs.
//!
//! A missing or invalid token answers `401` with `WWW-Authenticate: Bearer`
//! — the caller's own fault. An issuer that can't be reached, or is
//! misconfigured, answers `503` with `Retry-After: 30` instead: that's an
//! outage, not a bad token, and a client that treated it as one would log
//! every signed-in user out during a Logto blip. Either way the failure's
//! detail is logged; the token itself never is.

pub mod machine;
pub mod oidc;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

use self::oidc::AuthError;
use crate::AppState;

/// The caller identified by a verified Logto access token: its `sub` claim.
pub struct AuthUser(pub String);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AuthError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = bearer_token(&parts.headers).ok_or(AuthError::Missing)?;
        let sub = state.verifier.verify(token).await?;
        Ok(AuthUser(sub))
    }
}

/// The bearer token from an `Authorization` header, if any. The scheme is
/// matched case-insensitively (`Bearer`, `bearer`, `BEARER`, …) — RFC 7235
/// defines auth schemes as case-insensitive tokens, and at least one real
/// client in the wild lowercases it.
pub(crate) fn bearer_token(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    scheme.eq_ignore_ascii_case("bearer").then_some(token)
}

impl IntoResponse for AuthError {
    fn into_response(self) -> Response {
        match self {
            AuthError::Missing => unauthorized("missing bearer token"),
            AuthError::Invalid(reason) => {
                tracing::debug!(reason = %reason, "rejecting request: invalid bearer token");
                unauthorized("invalid token")
            }
            AuthError::Upstream(reason) => {
                tracing::error!(reason = %reason, "could not verify the token: the issuer is unreachable or misconfigured");
                unavailable("could not verify the token; try again shortly")
            }
        }
    }
}

/// `401` — the caller's token, or lack of one, is the problem.
fn unauthorized(message: &'static str) -> Response {
    let mut response =
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": message }))).into_response();
    response
        .headers_mut()
        .insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
    response
}

/// `503` with `Retry-After` — the issuer, not the token, is the problem.
/// Distinct from `401` so a client doesn't mistake an outage for a rejected
/// sign-in and log its user out.
fn unavailable(message: &'static str) -> Response {
    let mut response = (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "error": message })),
    )
        .into_response();
    response
        .headers_mut()
        .insert(header::RETRY_AFTER, HeaderValue::from_static("30"));
    response
}
