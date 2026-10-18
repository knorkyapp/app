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
use super::totals::{self, TotalsArgs};
use super::{clock, tasks, timers};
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
pub struct ListClientGoals {
    /// The client whose goals to list (an id from list_clients).
    pub client_id: String,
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
    /// Notes on the task, at most 10 000 characters; default none.
    pub notes: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct RenameTask {
    /// The task to rename (an id from list_tasks).
    pub task_id: String,
    /// The new title, 1–500 characters.
    pub title: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct StartTimer {
    /// The task to track time on (an id from list_tasks).
    pub task_id: String,
    /// A note on the new time entry; default none.
    pub note: Option<String>,
    /// Keep every other running timer running and track in parallel;
    /// default false, which stops them.
    pub keep_others_running: Option<bool>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct StopTimer {
    /// The task whose running timer to stop (an id from list_tasks).
    pub task_id: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct NoArguments {}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct SetTaskDone {
    /// The task to mark (an id from list_tasks).
    pub task_id: String,
    /// true marks it done, false open again.
    pub done: bool,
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
        description = "List the monthly work-time goals the user set for a client (id, label, minutes, h:mm), ascending by minutes. A label may be empty."
    )]
    async fn list_client_goals(
        &self,
        Parameters(args): Parameters<ListClientGoals>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(self.list_client_goals_for(&user, args).await)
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

    #[tool(
        description = "Start tracking time on a task. By default this STOPS every other running timer on the account (in every app) — pass keep_others_running: true to track in parallel instead. Ends a running break and reopens the task if it was done. Returns what it started and what it stopped."
    )]
    async fn start_timer(
        &self,
        Parameters(args): Parameters<StartTimer>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = timers::start(
            &self.pool,
            &self.columns,
            &user,
            &args.task_id,
            args.note.as_deref(),
            args.keep_others_running.unwrap_or(false),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Stop a task's running timer, in whichever app it runs. Returns what it stopped and how long each ran."
    )]
    async fn stop_timer(
        &self,
        Parameters(args): Parameters<StopTimer>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(timers::stop_task(&self.pool, &self.columns, &user, &args.task_id).await)
    }

    #[tool(
        description = "Stop every running timer on the account, in every app. Returns what it stopped and how long each ran."
    )]
    async fn stop_all_timers(
        &self,
        Parameters(_): Parameters<NoArguments>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(timers::stop_all(&self.pool, &self.columns, &user).await)
    }

    #[tool(
        description = "What runs now: each running timer's task and project, when it started, the time credited so far, and whether the AI assistant or an app started it."
    )]
    async fn get_running_timers(
        &self,
        Parameters(_): Parameters<NoArguments>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(timers::running(&self.pool, &user, clock::now()).await)
    }

    #[tool(
        description = "Mark a task done, or open again. Marking a task done stops its running timer first, as the app does."
    )]
    async fn set_task_done(
        &self,
        Parameters(args): Parameters<SetTaskDone>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome =
            tasks::set_done(&self.pool, &self.columns, &user, &args.task_id, args.done).await;
        respond(outcome)
    }

    #[tool(
        description = "Tracked time between two dates (inclusive, YYYY-MM-DD) in the user's IANA time zone (e.g. Europe/Berlin — always pass the user's zone). An entry counts on the day it started, as in the app. Group by task, project (default), client or day."
    )]
    async fn get_time_totals(
        &self,
        Parameters(args): Parameters<TotalsArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(totals::totals(&self.pool, &user, &args, clock::now()).await)
    }
}

impl Tools {
    async fn list_clients_for(&self, user: &str, args: ListClients) -> Outcome {
        let include_archived = args.include_archived.unwrap_or(false);
        let rows = reads::clients(&self.pool, user, include_archived).await?;
        Ok(json!(rows))
    }

    async fn list_client_goals_for(&self, user: &str, args: ListClientGoals) -> Outcome {
        let client = reads::client(&self.pool, user, &args.client_id)
            .await?
            .ok_or(ToolError::NotFound("client"))?;
        let goals = reads::client_goals(&self.pool, user, &client.id).await?;
        let goals: Vec<Value> = goals
            .into_iter()
            .map(|g| {
                json!({"id": g.id, "label": g.label, "minutes": g.minutes,
                       "hm": clock::hm_minutes(g.minutes)})
            })
            .collect();
        Ok(json!({"client_id": client.id, "client": client.name, "goals": goals}))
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

const INSTRUCTIONS: &str = "Time tracking: clients and their monthly goals, projects, tasks, timers and tracked time of the signed-in user. Ids come from the list tools. Times are ISO 8601; durations are given in minutes and as h:mm.";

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
