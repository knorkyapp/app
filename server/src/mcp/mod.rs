//! The hosted MCP server: AI clients (Claude) use the signed-in user's data
//! through the same write path as the apps. See
//! docs/superpowers/specs/2026-10-10-mcp-server-design.md.

pub mod answer;
pub mod auth;
pub mod banker;
pub mod breaks;
pub mod clock;
pub mod daylog;
pub mod earnings;
pub mod entries;
pub mod goals;
pub mod limits;
pub mod metadata;
pub mod prompts;
pub mod reads;
pub mod server;
pub mod tasks;
pub mod timers;
pub mod totals;
pub mod workdays;
pub mod writes;

use std::sync::Arc;
use std::time::Duration;

use axum::routing::get;
use axum::Router;
use rmcp::transport::streamable_http_server::session::never::NeverSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};

use crate::auth::oidc::Verifier;
use crate::AppState;

/// The device id the AI's writes and running entries carry. Mirrored in
/// `src/sync/assistant.ts`; `tests/assistant_device_id.rs` keeps them equal.
pub const ASSISTANT_DEVICE_ID: &str = "ai-assistant";

/// Where RFC 9728 puts the protected-resource metadata of a resource.
const METADATA_PATH: &str = "/.well-known/oauth-protected-resource";

/// How often the rate limits forget callers that are back to a full bucket.
const SWEEP_INTERVAL: Duration = Duration::from_secs(60);

pub struct McpState {
    pub resource: String,
    pub metadata_url: String,
    pub verifier: Verifier,
    pub limits: limits::Limits,
}

/// The resource's metadata address: RFC 9728 inserts the well-known segment
/// between the origin and the path, so `https://api.example.com/mcp` has
/// its metadata at
/// `https://api.example.com/.well-known/oauth-protected-resource/mcp`.
/// `resource` is a validated `MCP_RESOURCE` (see `config`).
pub fn metadata_url_for(resource: &str) -> String {
    let url = reqwest::Url::parse(resource).expect("MCP_RESOURCE is validated at startup");
    let origin = url.origin().ascii_serialization();
    let path = url.path().trim_end_matches('/');
    format!("{origin}{METADATA_PATH}{path}")
}

/// The MCP routes when `MCP_RESOURCE` is set: the public metadata routes
/// (to be rate-limited per address with the other routes) and the gated
/// `/mcp` (limited per user by its own gate instead).
pub struct Routes {
    pub metadata: Router<AppState>,
    pub gated: Router<AppState>,
}

/// The MCP routes, or none when `MCP_RESOURCE` is unset.
pub fn routes(state: &AppState) -> Option<Routes> {
    let mcp = state.mcp.as_ref()?;
    let url = reqwest::Url::parse(&mcp.resource).ok()?;
    let host = url.host_str()?;
    // The `Host` a client sends: the port only when it is not the scheme's
    // default, exactly as the URL spells it.
    let authority = match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    };
    let tools = server::Tools {
        pool: state.pool.clone(),
        columns: state.columns.clone(),
        default_capabilities: state.default_capabilities.clone(),
    };
    let service = StreamableHttpService::new(
        move || Ok(tools.clone()),
        Arc::new(NeverSessionManager::default()),
        StreamableHttpServerConfig::default()
            .with_legacy_session_mode(false)
            .with_json_response(true)
            .with_allowed_hosts([authority])
            .with_allowed_origins(state.cors_allowed_origins.clone())
            .enforce_origin_validation(),
    );
    let gated =
        Router::new()
            .nest_service("/mcp", service)
            .layer(axum::middleware::from_fn_with_state(
                state.clone(),
                auth::require_token,
            ));
    let metadata = Router::new()
        .route(
            &format!("{METADATA_PATH}{}", url.path()),
            get(metadata::protected_resource),
        )
        .route(METADATA_PATH, get(metadata::protected_resource));
    Some(Routes { metadata, gated })
}

/// Background work while MCP is on: the banker and the rate-limit sweep.
pub fn spawn_background(state: &AppState) {
    let Some(mcp) = state.mcp.clone() else {
        return;
    };
    tokio::spawn(banker::run(
        state.pool.clone(),
        state.columns.clone(),
        state.default_capabilities.clone(),
    ));
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(SWEEP_INTERVAL);
        loop {
            tick.tick().await;
            mcp.limits.sweep();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::metadata_url_for;

    #[test]
    fn the_metadata_sits_between_the_origin_and_the_resource_path() {
        assert_eq!(
            metadata_url_for("https://api.example.com/mcp"),
            "https://api.example.com/.well-known/oauth-protected-resource/mcp"
        );
    }

    #[test]
    fn the_metadata_url_keeps_a_non_default_port_and_a_deeper_path() {
        assert_eq!(
            metadata_url_for("http://127.0.0.1:8080/api/mcp"),
            "http://127.0.0.1:8080/.well-known/oauth-protected-resource/api/mcp"
        );
    }
}
