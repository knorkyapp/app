//! Linear and GitHub, reached with a token the user keeps in their account.
//! A browser has no OS keychain, and a desktop user may want the token on
//! every device they sign in on, so the token is stored here, sealed
//! (`sealed.rs`), and the service is called from here. The token never
//! travels back to any client.
//!
//! For each `{provider}`, `linear` or `github`:
//!
//! - `GET /integrations/{provider}`: `{"available", "connected"}` — whether
//!   this server can store tokens at all, and whether the caller has one
//!   stored.
//! - `PUT /integrations/{provider}/key` `{"key"}`: checks the token with the
//!   service, then stores it. `{"name"}` of the service's user on success.
//! - `DELETE /integrations/{provider}/key`: forgets it. Idempotent.
//!
//! And one route that forwards a request with the stored token, read-only
//! and a few at a time per user (`user_slots`):
//!
//! - `POST /integrations/linear/graphql` (`linear.rs`)
//! - `POST /integrations/github/rest` (`github.rs`)
//!
//! The AI chat's keys are kept the same way, under `anthropic`, `openai` and
//! `google`, for accounts whose plan has the AI chat. Its requests come
//! through `POST /integrations/ai/{provider}` (`ai.rs`), with the stored key
//! or one the desktop sends along from its keychain.
//!
//! The service's answer comes back wrapped, so a `401` from the service (a
//! revoked token) is never mistaken for this API refusing the sign-in.

pub mod ai;
pub mod github;
pub mod linear;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::json;
use zeroize::Zeroizing;

use crate::auth::AuthUser;
use crate::integration_keys;
use crate::sealed::KeySealer;
use crate::AppState;

/// Longer than any Linear key or GitHub token; a bound on what is sent on.
const MAX_KEY_LEN: usize = 512;

/// A service a token can be stored for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provider {
    Linear,
    Github,
    Ai(ai::AiProvider),
}

impl Provider {
    fn parse(name: &str) -> Option<Provider> {
        match name {
            "linear" => Some(Provider::Linear),
            "github" => Some(Provider::Github),
            other => ai::AiProvider::parse(other).map(Provider::Ai),
        }
    }

    /// The `provider` column, and the sealed token's associated data.
    pub fn id(self) -> &'static str {
        match self {
            Provider::Linear => "linear",
            Provider::Github => "github",
            Provider::Ai(ai) => ai.id(),
        }
    }

    /// The service's name, for the messages below.
    fn name(self) -> &'static str {
        match self {
            Provider::Linear => "Linear",
            Provider::Github => "GitHub",
            Provider::Ai(ai) => ai.name(),
        }
    }
}

#[derive(Deserialize)]
pub struct KeyBody {
    key: String,
}

/// What checking a token with its service found.
pub(crate) enum Verdict {
    /// The service knows it: the name of whose it is.
    Accepted(String),
    Rejected,
}

pub async fn status(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Path(provider): Path<String>,
) -> Response {
    let Some(provider) = Provider::parse(&provider) else {
        return unknown();
    };
    if state.sealer.is_none() {
        return Json(json!({ "available": false, "connected": false })).into_response();
    }
    match integration_keys::load(&state.pool, &sub, provider.id()).await {
        Ok(stored) => {
            Json(json!({ "available": true, "connected": stored.is_some() })).into_response()
        }
        Err(err) => internal(&format!("loading the {} key failed", provider.name()), &err),
    }
}

pub async fn put_key(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Path(provider): Path<String>,
    Json(body): Json<KeyBody>,
) -> Response {
    let Some(provider) = Provider::parse(&provider) else {
        return unknown();
    };
    let Some(sealer) = state.sealer.as_deref() else {
        return unavailable();
    };
    let name = provider.name();
    let key = body.key.trim();
    if key.is_empty() || key.len() > MAX_KEY_LEN {
        return error(
            StatusCode::BAD_REQUEST,
            &format!("the {name} key is empty or too long"),
        );
    }
    // it goes into a header: a line break or the like is a typo, not a key
    if !key.chars().all(|c| c.is_ascii_graphic()) {
        return error(
            StatusCode::BAD_REQUEST,
            &format!("the {name} key holds characters a key never has"),
        );
    }
    if let Provider::Ai(_) = provider {
        if let Err(response) = ai::require_ai_chat(&state, &sub).await {
            return *response;
        }
    }
    let verdict = match provider {
        Provider::Linear => linear::verify(&state, key).await,
        Provider::Github => github::verify(&state, key).await,
        Provider::Ai(ai) => ai::verify(&state, ai, key).await,
    };
    let owner = match verdict {
        Ok(Verdict::Accepted(owner)) => owner,
        Ok(Verdict::Rejected) => {
            return error(StatusCode::BAD_REQUEST, &format!("{name} rejected the key"))
        }
        Err(response) => return *response,
    };
    let sealed = sealer.seal(&sub, provider.id(), key);
    if let Err(err) = integration_keys::store(&state.pool, &sub, provider.id(), &sealed).await {
        return internal(&format!("storing the {name} key failed"), &err);
    }
    tracing::info!(user = %sub, provider = provider.id(), "integration key stored");
    Json(json!({ "name": owner })).into_response()
}

pub async fn delete_key(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Path(provider): Path<String>,
) -> Response {
    let Some(provider) = Provider::parse(&provider) else {
        return unknown();
    };
    if state.sealer.is_none() {
        return unavailable();
    }
    match integration_keys::delete(&state.pool, &sub, provider.id()).await {
        Ok(()) => {
            tracing::info!(user = %sub, provider = provider.id(), "integration key deleted");
            StatusCode::NO_CONTENT.into_response()
        }
        Err(err) => internal(
            &format!("deleting the {} key failed", provider.name()),
            &err,
        ),
    }
}

/// The caller's token for `provider`, opened; or the answer that says why
/// there is none. The answer is boxed: a `Response` is too large to return
/// by value in an `Err` (clippy's `result_large_err`).
pub(crate) async fn stored_key(
    state: &AppState,
    sealer: &KeySealer,
    sub: &str,
    provider: Provider,
) -> Result<Zeroizing<String>, Box<Response>> {
    let name = provider.name();
    let sealed = match integration_keys::load(&state.pool, sub, provider.id()).await {
        Ok(Some(sealed)) => sealed,
        Ok(None) => {
            return Err(Box::new(error(
                StatusCode::NOT_FOUND,
                &format!("no {name} key is stored"),
            )))
        }
        Err(err) => {
            return Err(Box::new(internal(
                &format!("loading the {name} key failed"),
                &err,
            )))
        }
    };
    sealer.open(sub, provider.id(), &sealed).map_err(|_| {
        // INTEGRATION_KEY_SECRET changed since it was stored: only the user
        // can help, by entering the key again
        tracing::warn!(provider = provider.id(), "a stored key no longer opens");
        Box::new(error(
            StatusCode::NOT_FOUND,
            &format!("the stored {name} key can no longer be read; enter it again"),
        ))
    })
}

/// Not reaching the service at all: a `502` (boxed, as in `stored_key`).
pub(crate) fn unreachable(provider: Provider, err: reqwest::Error) -> Box<Response> {
    // never the request itself: it carries the key
    tracing::warn!(error = %err.without_url(), provider = provider.id(), "service could not be reached");
    Box::new(error(
        StatusCode::BAD_GATEWAY,
        &format!("{} could not be reached", provider.name()),
    ))
}

pub(crate) fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

pub(crate) fn unavailable() -> Response {
    error(
        StatusCode::SERVICE_UNAVAILABLE,
        "this server cannot store integration keys",
    )
}

fn unknown() -> Response {
    error(StatusCode::NOT_FOUND, "no such integration")
}

fn internal(what: &str, err: &sqlx::Error) -> Response {
    tracing::error!(error = %err, "{what}");
    error(StatusCode::INTERNAL_SERVER_ERROR, what)
}
