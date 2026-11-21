//! The MCP tools that read and shape the catalog the time is tracked in: a
//! task's details and notes, tags, clients and projects. A tool set of its
//! own beside `server.rs`'s, joined into one in [`Tools::all_tools`].

use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::*;
use rmcp::service::RequestContext;
use rmcp::{tool, tool_router, ErrorData as McpError, RoleServer};

use super::server::{respond, Tools};
use crate::ops::args::*;
use crate::ops::channel::Channel;
use crate::ops::{lists, tasks};

impl Tools {
    /// Every tool: the time tools and the catalog's.
    pub(crate) fn all_tools() -> ToolRouter<Self> {
        Self::tool_router() + Self::catalog_router()
    }
}

#[tool_router(router = catalog_router, vis = "pub(crate)")]
impl Tools {
    #[tool(
        description = "One task as list_tasks lists it (project, client, type, due date, running state, estimate, tracked time, linked issues), and its notes.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn get_task(
        &self,
        Parameters(args): Parameters<GetTask>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(lists::task(&self.pool, &user, args).await)
    }

    #[tool(
        description = "Replace a task's notes with new text; \"\" clears them. To add to the notes, read them with get_task first and send the whole text.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn set_task_notes(
        &self,
        Parameters(args): Parameters<SetTaskNotes>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = tasks::set_notes(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args.task_id,
            &args.notes,
        )
        .await;
        respond(outcome)
    }
}
