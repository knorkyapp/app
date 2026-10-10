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
        // v1 has no permissions: the audience alone scopes the token.
        "scopes_supported": [],
    }))
}
