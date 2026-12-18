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
use crate::ops::{catalog, clients, lists, projects, tags, tasks};

impl Tools {
    /// Every tool: the time tools, the catalog's and the notes'.
    pub(crate) fn all_tools() -> ToolRouter<Self> {
        Self::tool_router() + Self::catalog_router() + Self::notes_router()
    }
}

#[tool_router(router = catalog_router, vis = "pub(crate)")]
impl Tools {
    #[tool(
        description = "One task as list_tasks lists it (its number, #12 in its project; project, client, type, due date, running state, estimate, tracked time, linked issues), and its notes.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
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

    #[tool(
        description = "List the user's workspaces: id, name, archived. Tags and clients belong to a workspace; most accounts have one.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn list_workspaces(
        &self,
        Parameters(_): Parameters<NoArguments>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(catalog::workspaces(&self.pool, &user).await)
    }

    #[tool(
        description = "List the user's tags: id, name, color, workspace_id, archived. Archived ones only with include_archived.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn list_tags(
        &self,
        Parameters(args): Parameters<ListTags>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(tags::list(&self.pool, &user, args).await)
    }

    #[tool(
        description = "Create a tag. Its name must be new in its workspace, in any case, archived tags included. Without workspace_id it goes in the account's only workspace.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn create_tag(
        &self,
        Parameters(args): Parameters<CreateTag>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(
            tags::create(
                &self.pool,
                &self.columns,
                &self.default_capabilities,
                &user,
                Channel::Assistant,
                &args,
            )
            .await,
        )
    }

    #[tool(
        description = "Put a tag on a task. The tag must be live, not archived, and of the task's workspace. A task that has the tag already keeps it; changed says whether anything was written.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn tag_task(
        &self,
        Parameters(args): Parameters<TaskTag>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(
            tags::tag_task(
                &self.pool,
                &self.columns,
                &self.default_capabilities,
                &user,
                Channel::Assistant,
                &args,
            )
            .await,
        )
    }

    #[tool(
        description = "Take a tag off a task. A task without the tag stays as it is; changed says whether anything was written.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn untag_task(
        &self,
        Parameters(args): Parameters<TaskTag>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(
            tags::untag_task(
                &self.pool,
                &self.columns,
                &self.default_capabilities,
                &user,
                Channel::Assistant,
                &args,
            )
            .await,
        )
    }

    #[tool(
        description = "Create a client: name, and optionally color, hourly_rate_cents and currency. Without workspace_id it goes in the account's only workspace. The plan's limit on clients applies.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn create_client(
        &self,
        Parameters(args): Parameters<CreateClient>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(
            clients::create(
                &self.pool,
                &self.columns,
                &self.default_capabilities,
                &user,
                Channel::Assistant,
                &args,
            )
            .await,
        )
    }

    #[tool(
        description = "Change a client: any of name, color, hourly_rate_cents (null clears it), currency, archived. What is left out stays as it is.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn update_client(
        &self,
        Parameters(args): Parameters<UpdateClient>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(
            clients::update(
                &self.pool,
                &self.columns,
                &self.default_capabilities,
                &user,
                Channel::Assistant,
                &args,
            )
            .await,
        )
    }

    #[tool(
        description = "Create a project: name, and optionally client_id, color, hourly_rate_cents and default_task_type (timed or todo). With a client it goes in the client's workspace. The plan's limit on projects applies.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn create_project(
        &self,
        Parameters(args): Parameters<CreateProject>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(
            projects::create(
                &self.pool,
                &self.columns,
                &self.default_capabilities,
                &user,
                Channel::Assistant,
                &args,
            )
            .await,
        )
    }

    #[tool(
        description = "Change a project: any of name, color, client_id (a client of the same workspace; null takes it off its client), hourly_rate_cents (null clears it), default_task_type, archived. What is left out stays as it is.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn update_project(
        &self,
        Parameters(args): Parameters<UpdateProject>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(
            projects::update(
                &self.pool,
                &self.columns,
                &self.default_capabilities,
                &user,
                Channel::Assistant,
                &args,
            )
            .await,
        )
    }
}
