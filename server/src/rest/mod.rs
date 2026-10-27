//! The REST API at `/api/v1`: the same operations as the MCP tools
//! (`crate::ops`), for scripts and other tools that call it with an API
//! key. See docs/rest-api.md.

pub mod auth;
pub mod error;
pub mod reads;

use axum::routing::get;
use axum::Router;

use crate::AppState;

/// Where the API lives.
pub const BASE: &str = "/api/v1";

/// The gated routes: every one needs a key or token (`auth`). Kept out of
/// the per-address rate limit, since the gate limits per user.
pub fn routes(state: &AppState) -> Router<AppState> {
    let api = Router::new().route("/clients", get(reads::clients));
    Router::new()
        .nest(BASE, api)
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            auth::require_caller,
        ))
}
