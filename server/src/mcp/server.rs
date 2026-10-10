//! The MCP tools. One `Tools` value per request (the service is stateless);
//! each tool reads the caller from the request parts the auth gate filled.

use std::sync::Arc;

use rmcp::model::*;
use rmcp::service::RequestContext;
use rmcp::{tool_handler, tool_router, ErrorData as McpError, RoleServer, ServerHandler};
use sqlx::PgPool;

use super::auth::McpUser;
use crate::schema::Columns;

#[derive(Clone)]
pub struct Tools {
    pub pool: PgPool,
    pub columns: Arc<Columns>,
}

/// The verified caller's `sub`. The gate guarantees it; its absence is a
/// wiring bug, answered as an internal error rather than trusting anyone.
pub fn user(ctx: &RequestContext<RoleServer>) -> Result<String, McpError> {
    ctx.extensions
        .get::<axum::http::request::Parts>()
        .and_then(|parts| parts.extensions.get::<McpUser>())
        .map(|user| user.0.clone())
        .ok_or_else(|| McpError::internal_error("the request carries no verified user", None))
}

// `allow_empty` until Task 3 adds the first tool: the macro refuses an
// impl without one.
#[tool_router(allow_empty)]
impl Tools {}

const INSTRUCTIONS: &str = "Time tracking: clients, projects, tasks, timers and tracked time of the signed-in user. Ids come from the list tools. Times are ISO 8601; durations are given in minutes and as h:mm.";

#[tool_handler]
impl ServerHandler for Tools {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(
                Implementation::new(env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION"))
                    .with_title("Time tracker"),
            )
            .with_instructions(INSTRUCTIONS)
    }
}
