//! RFC 9728 Protected Resource Metadata: tells an MCP client which
//! authorization server issues tokens for this resource. Public. Also the
//! domain challenge of OpenAI's plugin portal.

use axum::extract::State;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::AppState;

pub async fn protected_resource(State(state): State<AppState>) -> Json<Value> {
    let mcp = state.mcp.as_ref().expect("routed only when MCP is on");
    Json(json!({
        "resource": mcp.resource,
        "authorization_servers": [state.oidc_issuer],
        "bearer_methods_supported": ["header"],
        // v1 has no permissions: the audience alone scopes the token. But a
        // client asks for the scopes listed here, and Logto refuses a request
        // with no scope it grants: `openid` is the one it always grants.
        // `offline_access` lets a client that also asks for consent get a
        // refresh token and stay signed in without a browser; one that does
        // not ask for consent gets an access token alone, as before.
        // `email`: ChatGPT reads the verified address from Logto's UserInfo,
        // for a workspace that limits plugins to its own email domain.
        "scopes_supported": ["openid", "offline_access", "email"],
    }))
}

/// The token OpenAI's plugin portal asks for, exactly and as plain text, to
/// prove the MCP host is ours; `404` while none is set.
pub async fn openai_apps_challenge(State(state): State<AppState>) -> Response {
    let mcp = state.mcp.as_ref().expect("routed only when MCP is on");
    match &mcp.openai_apps_challenge {
        Some(token) => (
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            token.clone(),
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}
