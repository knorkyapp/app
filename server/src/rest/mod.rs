//! The REST API at `/api/v1`: the same operations as the MCP tools
//! (`crate::ops`), for scripts and other tools that call it with an API
//! key. See docs/rest-api.md.

pub mod auth;
pub mod error;
pub mod extract;
pub mod openapi;
pub mod reads;
pub mod table;
pub mod writes;

use std::collections::BTreeMap;

use axum::routing::MethodRouter;
use axum::Router;

use crate::AppState;

/// Where the API lives.
pub const BASE: &str = "/api/v1";

/// Where the OpenAPI document is served; public, rate-limited per address
/// with the other public routes.
pub const OPENAPI_PATH: &str = "/api/v1/openapi.json";

/// The gated routes, built from [`table::routes`]: every one needs a key or
/// token (`auth`). Kept out of the per-address rate limit, since the gate
/// limits per user.
pub fn routes(state: &AppState) -> Router<AppState> {
    let mut by_path: BTreeMap<&str, MethodRouter<AppState>> = BTreeMap::new();
    for route in table::routes() {
        let handler = (route.handler)();
        let merged = match by_path.remove(route.path) {
            Some(earlier) => earlier.merge(handler),
            None => handler,
        };
        by_path.insert(route.path, merged);
    }
    let api = by_path
        .into_iter()
        .fold(Router::new(), |api, (path, handler)| {
            api.route(path, handler)
        })
        // a method a path does not take answers in the API's {"error"} shape,
        // so a script has something to log, not an empty 405
        .method_not_allowed_fallback(|| async {
            error::refusal(
                axum::http::StatusCode::METHOD_NOT_ALLOWED,
                "this address does not take that method; openapi.json lists what each one takes (tasks cannot be deleted yet: mark them done)",
            )
        });
    Router::new()
        .nest(BASE, api)
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            auth::require_caller,
        ))
}
