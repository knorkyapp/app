//! RFC 9728 Protected Resource Metadata: tells an MCP client which
//! authorization server issues tokens for this resource. Public.

use axum::extract::State;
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
        "scopes_supported": ["openid", "offline_access"],
    }))
}
