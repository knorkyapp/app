//! The gate in front of `/mcp`: a Logto access token whose audience is
//! `MCP_RESOURCE` (never the sync API's), then the per-user rate limit.
//! Missing or invalid: `401` with the `WWW-Authenticate` challenge the MCP
//! spec requires, naming the metadata document. Issuer unreachable: `503`,
//! as on every other route.

use std::net::{IpAddr, SocketAddr};

use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

use crate::auth::oidc::AuthError;
use crate::AppState;

/// The verified caller: the token's `sub`. Inserted into the request's
/// extensions for the tool handlers.
#[derive(Clone, Debug)]
pub struct McpUser(pub String);

pub async fn require_token(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    mut request: Request,
    next: Next,
) -> Response {
    let mcp = state.mcp.clone().expect("routed only when MCP is on");
    let verified = match bearer(request.headers()) {
        Some(token) => mcp.verifier.verify(token).await,
        None => Err(AuthError::Missing),
    };
    match verified {
        Ok(sub) => {
            if !mcp.limits.user_allowed(&sub) {
                return too_many();
            }
            request.extensions_mut().insert(McpUser(sub));
            next.run(request).await
        }
        Err(AuthError::Upstream(reason)) => {
            tracing::error!(reason = %reason, "mcp: could not verify the token");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                [(header::RETRY_AFTER, "30")],
                Json(json!({"error": "could not verify the token; try again shortly"})),
            )
                .into_response()
        }
        Err(_) => {
            let ip = client_ip(request.headers(), peer, state.trust_proxy_header);
            if !mcp.limits.address_allowed(ip) {
                return too_many();
            }
            let challenge = format!("Bearer resource_metadata=\"{}\"", mcp.metadata_url);
            let mut response = (
                StatusCode::UNAUTHORIZED,
                Json(json!({"error": "sign in to use this MCP server"})),
            )
                .into_response();
            response.headers_mut().insert(
                header::WWW_AUTHENTICATE,
                HeaderValue::from_str(&challenge)
                    .expect("the metadata URL is a valid header value"),
            );
            response
        }
    }
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    scheme
        .eq_ignore_ascii_case("bearer")
        .then_some(token.trim())
}

/// The proxy-forwarded address when `TRUST_PROXY_HEADER` is on (first
/// `X-Forwarded-For` entry), else the TCP peer.
fn client_ip(headers: &HeaderMap, peer: SocketAddr, trust_proxy: bool) -> IpAddr {
    if trust_proxy {
        if let Some(ip) = headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(',').next())
            .and_then(|v| v.trim().parse().ok())
        {
            return ip;
        }
    }
    peer.ip()
}

fn too_many() -> Response {
    (
        StatusCode::TOO_MANY_REQUESTS,
        Json(json!({"error": "too many requests; slow down"})),
    )
        .into_response()
}
