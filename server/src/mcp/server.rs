//! The MCP tools. One `Tools` value per request (the service is stateless);
//! each tool reads the caller from the request parts the auth gate filled.

use std::sync::Arc;

use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::*;
use rmcp::service::RequestContext;
use rmcp::{tool, tool_handler, tool_router, ErrorData as McpError, RoleServer, ServerHandler};
use serde_json::{json, Value};
use sqlx::PgPool;

use super::answer::{self, ToolError};
use super::auth::McpUser;
use super::reads::{self, TaskFilter};
use super::tasks;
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

/// The most tasks `list_tasks` returns, and how many when not told.
const TASK_LIMIT_MAX: i64 = 200;
const TASK_LIMIT_DEFAULT: i64 = 50;

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct ListClients {
    /// Also list archived clients; default false.
    pub include_archived: Option<bool>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct ListProjects {
    /// Only projects of this client (an id from list_clients).
    pub client_id: Option<String>,
    /// Also list archived projects; default false.
    pub include_archived: Option<bool>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct ListTasks {
    /// Only tasks of this project (an id from list_projects).
    pub project_id: Option<String>,
    /// "open" (default), "done" or "all".
    pub status: Option<String>,
    /// Case-insensitive text the title must contain.
    pub search: Option<String>,
    /// At most this many tasks, 1–200; default 50.
    pub limit: Option<i64>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct CreateTask {
    /// The project to add the task to (an id from list_projects).
    pub project_id: String,
    /// The task's title, 1–500 characters.
    pub title: String,
    /// Notes on the task; default none.
    pub notes: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct RenameTask {
    /// The task to rename (an id from list_tasks).
    pub task_id: String,
    /// The new title, 1–500 characters.
    pub title: String,
}

/// One tool's work: its JSON answer, or why not.
type Outcome = Result<Value, ToolError>;

fn respond(outcome: Outcome) -> Result<CallToolResult, McpError> {
    match outcome {
        Ok(value) => answer::ok(value),
        Err(err) => answer::fail(err),
    }
}

/// `list_tasks`'s filter from its arguments, refusing invalid values
/// before any query.
fn task_filter(args: ListTasks) -> Result<TaskFilter, ToolError> {
    let done = match args.status.as_deref().unwrap_or("open") {
        "open" => Some(false),
        "done" => Some(true),
        "all" => None,
        _ => {
            return Err(ToolError::Refused(
                "status must be open, done or all.".to_string(),
            ))
        }
    };
    let limit = args.limit.unwrap_or(TASK_LIMIT_DEFAULT);
    if !(1..=TASK_LIMIT_MAX).contains(&limit) {
        return Err(ToolError::Refused(format!(
            "limit must be within 1–{TASK_LIMIT_MAX}."
        )));
    }
    Ok(TaskFilter {
        project_id: args.project_id,
        done,
        search: args.search,
        limit,
    })
}

#[tool_router]
impl Tools {
    #[tool(
        description = "List the user's clients (id, name, archived), ordered by name. Archived clients only when include_archived is true."
    )]
    async fn list_clients(
        &self,
        Parameters(args): Parameters<ListClients>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(self.list_clients_for(&user, args).await)
    }

    #[tool(
        description = "List the user's projects (id, name, client_id, client name, archived), ordered by name, optionally only those of one client. Archived projects only when include_archived is true."
    )]
    async fn list_projects(
        &self,
        Parameters(args): Parameters<ListProjects>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(self.list_projects_for(&user, args).await)
    }

    #[tool(
        description = "List the user's tasks with their project and client, and whether each is running. Defaults to open tasks, at most 50."
    )]
    async fn list_tasks(
        &self,
        Parameters(args): Parameters<ListTasks>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(self.list_tasks_for(&user, args).await)
    }

    #[tool(description = "Create a task at the top of a project. Returns the new task's id.")]
    async fn create_task(
        &self,
        Parameters(args): Parameters<CreateTask>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = tasks::create(
            &self.pool,
            &self.columns,
            &user,
            &args.project_id,
            &args.title,
            args.notes.as_deref(),
        )
        .await;
        respond(outcome)
    }

    #[tool(description = "Give a task a new title.")]
    async fn rename_task(
        &self,
        Parameters(args): Parameters<RenameTask>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome =
            tasks::rename(&self.pool, &self.columns, &user, &args.task_id, &args.title).await;
        respond(outcome)
    }
}

impl Tools {
    async fn list_clients_for(&self, user: &str, args: ListClients) -> Outcome {
        let include_archived = args.include_archived.unwrap_or(false);
        let rows = reads::clients(&self.pool, user, include_archived).await?;
        Ok(json!(rows))
    }

    async fn list_projects_for(&self, user: &str, args: ListProjects) -> Outcome {
        let include_archived = args.include_archived.unwrap_or(false);
        let client_id = args.client_id.as_deref();
        let rows = reads::projects(&self.pool, user, client_id, include_archived).await?;
        Ok(json!(rows))
    }

    async fn list_tasks_for(&self, user: &str, args: ListTasks) -> Outcome {
        let filter = task_filter(args)?;
        let rows = reads::tasks(&self.pool, user, &filter).await?;
        Ok(json!(rows))
    }
}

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
