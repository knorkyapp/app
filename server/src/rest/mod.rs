//! The REST API at `/api/v1`: the same operations as the MCP tools
//! (`crate::ops`), for scripts and other tools that call it with an API
//! key. See docs/rest-api.md.

pub mod auth;
pub mod error;
pub mod extract;
pub mod reads;
pub mod writes;

use axum::routing::{get, patch, post, put};
use axum::Router;

use crate::AppState;

/// Where the API lives.
pub const BASE: &str = "/api/v1";

/// The gated routes: every one needs a key or token (`auth`). Kept out of
/// the per-address rate limit, since the gate limits per user.
pub fn routes(state: &AppState) -> Router<AppState> {
    let api = Router::new()
        .route("/clients", get(reads::clients))
        .route("/projects", get(reads::projects))
        .route("/tasks", get(reads::tasks).post(writes::create_task))
        .route("/tasks/{task_id}", patch(writes::patch_task))
        .route("/timers", get(reads::timers).post(writes::start_timer))
        .route("/timers/stop", post(writes::stop_all_timers))
        .route("/timers/{task_id}/stop", post(writes::stop_timer))
        .route(
            "/break",
            post(writes::start_break).delete(writes::end_break),
        )
        .route("/reports/totals", get(reads::totals))
        .route("/reports/goals", get(reads::goals))
        .route("/reports/earnings", get(reads::earnings))
        .route("/entries", get(reads::day_log).post(writes::add_entry))
        .route(
            "/entries/{entry_id}",
            patch(writes::update_entry).delete(writes::delete_entry),
        )
        .route("/working-days/{date}", put(writes::set_working_day));
    Router::new()
        .nest(BASE, api)
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            auth::require_caller,
        ))
}
