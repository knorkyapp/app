//! The AI chat's requests: `POST /integrations/ai/{provider}`
//! `{"key"?, "method", "path", "body"}` sends one request to Anthropic, OpenAI
//! or Google with the user's own key, and answers `{"status", "headers",
//! "body"}`. No client ever talks to an AI service directly: every request of
//! the chat comes through here.
//!
//! The key is the one kept sealed in the account (`mod.rs`), or, when the
//! desktop keeps it in its keychain, sent along with each request. A key is
//! never logged, nor is any body. Only accounts whose plan has the `ai-chat`
//! feature are forwarded, only the paths the chat uses (`is_allowed`), a few
//! at a time per user (`ai_slots`).

use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use zeroize::Zeroizing;

use super::{error, stored_key, unavailable, unreachable, Provider, Verdict};
use crate::auth::AuthUser;
use crate::ops::access::has_ai_chat;
use crate::AppState;

/// Longer than any provider's key.
const MAX_KEY_LEN: usize = 512;
/// Longer than any path the chat builds.
const MAX_PATH_LEN: usize = 300;
/// One answer of a model with tools can take this long.
pub const AI_TIMEOUT: Duration = Duration::from_secs(120);
/// The answer headers passed back: when a rate limit lifts.
const PASSED_HEADERS: [&str; 1] = ["retry-after"];
/// The Anthropic API version the chat's payloads are written in.
const ANTHROPIC_VERSION: &str = "2023-06-01";
/// Checking a key is one short request.
const CHECK_TIMEOUT: Duration = Duration::from_secs(15);

/// An AI service the chat can use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AiProvider {
    Anthropic,
    OpenAi,
    Google,
}

impl AiProvider {
    pub(crate) fn parse(name: &str) -> Option<AiProvider> {
        match name {
            "anthropic" => Some(AiProvider::Anthropic),
            "openai" => Some(AiProvider::OpenAi),
            "google" => Some(AiProvider::Google),
            _ => None,
        }
    }

    /// The name in the routes, and the stored key's `provider`.
    pub(crate) fn id(self) -> &'static str {
        match self {
            AiProvider::Anthropic => "anthropic",
            AiProvider::OpenAi => "openai",
            AiProvider::Google => "google",
        }
    }

    pub(crate) fn name(self) -> &'static str {
        match self {
            AiProvider::Anthropic => "Anthropic",
            AiProvider::OpenAi => "OpenAI",
            AiProvider::Google => "Google",
        }
    }

    /// The key's check: a list of models, which costs nothing.
    fn check_path(self) -> &'static str {
        match self {
            AiProvider::Anthropic => "/v1/models?limit=1",
            AiProvider::OpenAi => "/v1/models",
            AiProvider::Google => "/v1beta/models?pageSize=1",
        }
    }

    /// `request` with `key` in this service's header.
    fn with_key(self, request: reqwest::RequestBuilder, key: &str) -> reqwest::RequestBuilder {
        match self {
            AiProvider::Anthropic => request
                .header("x-api-key", key)
                .header("anthropic-version", ANTHROPIC_VERSION),
            AiProvider::OpenAi => request.bearer_auth(key),
            AiProvider::Google => request.header("x-goog-api-key", key),
        }
    }

    fn base_url(self, state: &AppState) -> &str {
        match self {
            AiProvider::Anthropic => &state.ai_api_urls.anthropic,
            AiProvider::OpenAi => &state.ai_api_urls.openai,
            AiProvider::Google => &state.ai_api_urls.google,
        }
    }
}

#[derive(Deserialize)]
pub struct ForwardBody {
    /// Sent by a desktop that keeps the key in its keychain; else the stored one.
    #[serde(default)]
    key: Option<String>,
    method: String,
    path: String,
    #[serde(default)]
    body: Option<Value>,
}

pub async fn forward(
    State(state): State<AppState>,
    AuthUser(sub): AuthUser,
    Path(provider): Path<String>,
    Json(request): Json<ForwardBody>,
) -> Response {
    let Some(provider) = AiProvider::parse(&provider) else {
        return error(StatusCode::NOT_FOUND, "no such AI service");
    };
    let sent = request.key.as_deref().map(str::trim);
    if sent.is_some_and(|key| {
        key.is_empty() || key.len() > MAX_KEY_LEN || !key.chars().all(|c| c.is_ascii_graphic())
    }) {
        return error(StatusCode::BAD_REQUEST, "the key is malformed");
    }
    let post = match request.method.as_str() {
        "GET" => false,
        "POST" => true,
        _ => return error(StatusCode::BAD_REQUEST, "only GET and POST are forwarded"),
    };
    if !is_allowed(provider, post, &request.path) || (post != request.body.is_some()) {
        tracing::warn!(user = %sub, provider = provider.id(), "refused an AI request outside the allowed paths");
        return error(
            StatusCode::FORBIDDEN,
            "only the AI chat's own requests are forwarded",
        );
    }
    if let Err(response) = require_ai_chat(&state, &sub).await {
        return *response;
    }
    let key = match sent {
        Some(key) => Zeroizing::new(key.to_string()),
        None => {
            let Some(sealer) = state.sealer.as_deref() else {
                return unavailable();
            };
            match stored_key(&state, sealer, &sub, Provider::Ai(provider)).await {
                Ok(key) => key,
                Err(response) => return *response,
            }
        }
    };
    let Some(_slot) = state.ai_slots.take(&sub) else {
        return error(
            StatusCode::TOO_MANY_REQUESTS,
            "too many AI requests at once",
        );
    };

    let url = format!("{}{}", provider.base_url(&state), request.path);
    let outgoing = if post {
        state.http.post(url).json(&request.body)
    } else {
        state.http.get(url)
    };
    let outgoing = provider.with_key(outgoing, &key);
    let response = match outgoing.timeout(AI_TIMEOUT).send().await {
        Ok(response) => response,
        Err(err) => {
            // never the request itself: it carries the key
            tracing::warn!(error = %err.without_url(), provider = provider.id(), "AI service could not be reached");
            return error(
                StatusCode::BAD_GATEWAY,
                "the AI service could not be reached",
            );
        }
    };
    let status = response.status().as_u16();
    let headers: Map<String, Value> = PASSED_HEADERS
        .iter()
        .filter_map(|name| {
            let value = response.headers().get(*name)?.to_str().ok()?;
            Some((name.to_string(), Value::String(value.to_string())))
        })
        .collect();
    // an answer that is not JSON (a proxy's error page) is passed on as null
    let body = response.json::<Value>().await.unwrap_or(Value::Null);
    Json(json!({ "status": status, "headers": headers, "body": body })).into_response()
}

/// `Err` with the answer to give, unless `sub`'s plan has the AI chat.
pub(crate) async fn require_ai_chat(state: &AppState, sub: &str) -> Result<(), Box<Response>> {
    match has_ai_chat(&state.pool, &state.default_capabilities, sub).await {
        Ok(true) => Ok(()),
        Ok(false) => Err(Box::new(error(
            StatusCode::FORBIDDEN,
            "the AI chat is not part of this account's plan",
        ))),
        Err(err) => {
            tracing::error!(error = %err, "could not read the account's capabilities");
            Err(Box::new(error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "could not read the plan",
            )))
        }
    }
}

/// Whether the service takes `key`, before it is stored. A refusal is
/// `401`/`403`; Google answers a key it does not know with `400`.
pub(crate) async fn verify(
    state: &AppState,
    provider: AiProvider,
    key: &str,
) -> Result<Verdict, Box<Response>> {
    let url = format!("{}{}", provider.base_url(state), provider.check_path());
    let response = provider
        .with_key(state.http.get(url), key)
        .timeout(CHECK_TIMEOUT)
        .send()
        .await
        .map_err(|err| unreachable(Provider::Ai(provider), err))?;
    let status = response.status();
    if status.is_success() {
        // an AI service names no account a key belongs to
        return Ok(Verdict::Accepted(String::new()));
    }
    let refused = matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
        || (provider == AiProvider::Google && status == StatusCode::BAD_REQUEST);
    if refused {
        return Ok(Verdict::Rejected);
    }
    tracing::warn!(
        provider = provider.id(),
        status = status.as_u16(),
        "unexpected answer to a key check"
    );
    Err(Box::new(error(
        StatusCode::BAD_GATEWAY,
        &format!("{} answered the key check unexpectedly", provider.name()),
    )))
}

/// The requests the chat sends: one model answer, and the key's check (a
/// list of models, which costs nothing).
fn is_allowed(provider: AiProvider, post: bool, path: &str) -> bool {
    if path.len() > MAX_PATH_LEN || !path.chars().all(|c| c.is_ascii_graphic()) {
        return false;
    }
    match (provider, post) {
        (AiProvider::Anthropic, true) => path == "/v1/messages",
        (AiProvider::Anthropic, false) => path == "/v1/models?limit=1",
        (AiProvider::OpenAi, true) => matches!(path, "/v1/responses" | "/v1/chat/completions"),
        (AiProvider::OpenAi, false) => path == "/v1/models",
        (AiProvider::Google, true) => path
            .strip_prefix("/v1beta/models/")
            .and_then(|rest| rest.strip_suffix(":generateContent"))
            .is_some_and(is_model_name),
        (AiProvider::Google, false) => path == "/v1beta/models?pageSize=1",
    }
}

/// A model's name: letters, digits, dot, dash, underscore, never only dots.
fn is_model_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        && !name.chars().all(|c| c == '.')
}

#[cfg(test)]
mod tests {
    use super::{is_allowed, AiProvider};

    #[test]
    fn the_chats_own_requests_are_allowed() {
        assert!(is_allowed(AiProvider::Anthropic, true, "/v1/messages"));
        assert!(is_allowed(
            AiProvider::Anthropic,
            false,
            "/v1/models?limit=1"
        ));
        assert!(is_allowed(AiProvider::OpenAi, true, "/v1/responses"));
        assert!(is_allowed(AiProvider::OpenAi, true, "/v1/chat/completions"));
        assert!(is_allowed(AiProvider::OpenAi, false, "/v1/models"));
        assert!(is_allowed(
            AiProvider::Google,
            true,
            "/v1beta/models/gemini-pro-latest:generateContent"
        ));
        assert!(is_allowed(
            AiProvider::Google,
            false,
            "/v1beta/models?pageSize=1"
        ));
    }

    #[test]
    fn anything_else_is_not() {
        for (provider, post, path) in [
            (AiProvider::Anthropic, false, "/v1/messages"),
            (AiProvider::Anthropic, true, "/v1/messages/batches"),
            (AiProvider::Anthropic, true, "/v1/files"),
            (AiProvider::Anthropic, true, "/v1/messages?x=1"),
            (AiProvider::OpenAi, true, "/v1/files"),
            (AiProvider::OpenAi, true, "/v1/fine_tuning/jobs"),
            (
                AiProvider::Google,
                true,
                "/v1beta/models/../files:generateContent",
            ),
            (
                AiProvider::Google,
                true,
                "/v1beta/models/..:generateContent",
            ),
            (
                AiProvider::Google,
                true,
                "/v1beta/models/a/b:generateContent",
            ),
            (
                AiProvider::Google,
                true,
                "/v1beta/models/x:streamGenerateContent",
            ),
            (AiProvider::Google, false, "/v1beta/files"),
            (AiProvider::Anthropic, true, "//evil.example/v1/messages"),
            (AiProvider::OpenAi, true, "/v1/responses\n"),
        ] {
            assert!(!is_allowed(provider, post, path), "{path}");
        }
    }
}
