//! The MCP tools. One `Tools` value per request (the service is stateless);
//! each tool reads the caller from the request parts the auth gate filled.

use std::collections::HashMap;
use std::sync::Arc;

use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::*;
use rmcp::service::RequestContext;
use rmcp::{
    prompt_handler, tool, tool_handler, tool_router, ErrorData as McpError, RoleServer,
    ServerHandler,
};
use serde_json::{json, Value};
use sqlx::PgPool;

use super::answer;
use super::auth::McpUser;
use crate::capabilities::Capabilities;
use crate::ops::clock::{hm, minutes};
use crate::ops::daylog::{self, DayLogArgs};
use crate::ops::earnings::{self, EarningsArgs};
use crate::ops::entries::{self, AddEntryArgs, DeleteEntryArgs, UpdateEntryArgs};
use crate::ops::error::OpError;
use crate::ops::goals::{self, GoalProgressArgs};
use crate::ops::reads::{self, TaskFilter};
use crate::ops::totals::{self, TotalsArgs};
use crate::ops::{breaks, clock, tasks, timers, workdays};
use crate::schema::Columns;

#[derive(Clone)]
pub struct Tools {
    pub pool: PgPool,
    pub columns: Arc<Columns>,
    pub default_capabilities: Arc<Capabilities>,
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
    /// Only tasks linked to this issue: its key (LIN-123, repo#42,
    /// owner/repo#42) or URL, case-insensitive.
    pub issue: Option<String>,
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
    /// The issue the task is for, linked as the app links it; default none.
    pub link: Option<tasks::NewLink>,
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
    /// What was done, at most 2 000 characters; replaces the entry's note.
    /// Default: the note stays as it is.
    pub note: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct StartBreak {
    /// A note on the break, at most 2 000 characters; default none.
    pub note: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct EndBreak {
    /// Bring back the timers the break stopped; default true. Only a break
    /// the AI assistant started knows what it stopped.
    pub resume: Option<bool>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct SetWorkingDay {
    /// The day, as YYYY-MM-DD.
    pub date: String,
    /// true makes it a working day, false a day off.
    pub working: bool,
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
type Outcome = Result<Value, OpError>;

fn respond(outcome: Outcome) -> Result<CallToolResult, McpError> {
    match outcome {
        Ok(value) => answer::ok(value),
        Err(err) => answer::fail(err),
    }
}

/// `list_tasks`'s filter from its arguments, refusing invalid values
/// before any query.
fn task_filter(args: ListTasks) -> Result<TaskFilter, OpError> {
    let done = match args.status.as_deref().unwrap_or("open") {
        "open" => Some(false),
        "done" => Some(true),
        "all" => None,
        _ => {
            return Err(OpError::Refused(
                "status must be open, done or all.".to_string(),
            ))
        }
    };
    let limit = args.limit.unwrap_or(TASK_LIMIT_DEFAULT);
    if !(1..=TASK_LIMIT_MAX).contains(&limit) {
        return Err(OpError::Refused(format!(
            "limit must be within 1–{TASK_LIMIT_MAX}."
        )));
    }
    Ok(TaskFilter {
        project_id: args.project_id,
        done,
        search: args.search,
        issue: args.issue.filter(|i| !i.trim().is_empty()),
        limit,
    })
}

#[tool_router]
impl Tools {
    #[tool(
        description = "List the user's clients (id, name, archived), ordered by name. Archived clients only when include_archived is true.",
        annotations(read_only_hint = true, open_world_hint = false)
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
        description = "List the user's projects (id, name, client_id, client name, archived), ordered by name, optionally only those of one client. Archived projects only when include_archived is true.",
        annotations(read_only_hint = true, open_world_hint = false)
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
        description = "List the user's tasks with their project and client, whether each is running, its estimate, the time tracked on it in all, and the Linear / GitHub issues it is linked to. Defaults to open tasks, at most 50. Pass issue (e.g. LIN-123 or owner/repo#42) to find the task for an issue.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn list_tasks(
        &self,
        Parameters(args): Parameters<ListTasks>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(self.list_tasks_for(&user, args).await)
    }

    #[tool(
        description = "Create a task at the top of a project, optionally linked to the Linear or GitHub issue it is for (an issue belongs to one task: check list_tasks with issue first). Returns the new task's id.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn create_task(
        &self,
        Parameters(args): Parameters<CreateTask>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = tasks::create(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            &args.project_id,
            &args.title,
            args.notes.as_deref(),
            args.link.as_ref(),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Give a task a new title.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn rename_task(
        &self,
        Parameters(args): Parameters<RenameTask>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = tasks::rename(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            &args.task_id,
            &args.title,
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Start tracking time on a task. By default this STOPS every other running timer on the account (in every app) — pass keep_others_running: true to track in parallel instead. Ends a running break and reopens the task if it was done. Returns what it started and what it stopped.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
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
            &self.default_capabilities,
            &user,
            &args.task_id,
            args.note.as_deref(),
            args.keep_others_running.unwrap_or(false),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Stop a task's running timer, in whichever app it runs, optionally noting what was done. Returns what it stopped and how long each ran.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn stop_timer(
        &self,
        Parameters(args): Parameters<StopTimer>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = timers::stop_task(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            &args.task_id,
            args.note.as_deref(),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Stop every running timer on the account, in every app. Returns what it stopped and how long each ran.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn stop_all_timers(
        &self,
        Parameters(_): Parameters<NoArguments>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(
            timers::stop_all(&self.pool, &self.columns, &self.default_capabilities, &user).await,
        )
    }

    #[tool(
        description = "What runs now: each running timer's task and project, when it started, the time credited so far, and whether the AI assistant or an app started it; and the running break, if the user is on one.",
        annotations(read_only_hint = true, open_world_hint = false)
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
        description = "Start a break (\"I'm taking lunch\"): stops every running timer on the account, in every app, and records the break. A break already running is joined. end_break, or starting a timer, ends it.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn start_break(
        &self,
        Parameters(args): Parameters<StartBreak>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = breaks::start(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            args.note.as_deref(),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "End the running break (\"I'm back\"). By default a break the AI assistant started brings back the timers it stopped, except tasks done or running again meanwhile. Returns how long the break was and what was resumed.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn end_break(
        &self,
        Parameters(args): Parameters<EndBreak>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let resume = args.resume.unwrap_or(true);
        respond(
            breaks::end(
                &self.pool,
                &self.columns,
                &self.default_capabilities,
                &user,
                resume,
            )
            .await,
        )
    }

    #[tool(
        description = "Mark a task done, or open again. Marking a task done stops its running timer first, as the app does.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn set_task_done(
        &self,
        Parameters(args): Parameters<SetTaskDone>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = tasks::set_done(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            &args.task_id,
            args.done,
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Tracked time between two dates (inclusive, YYYY-MM-DD) in the user's IANA time zone (e.g. Europe/Berlin — always pass the user's zone). An entry counts on the day it started, as in the app. Group by task, project (default), client or day.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn get_time_totals(
        &self,
        Parameters(args): Parameters<TotalsArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(totals::totals(&self.pool, &user, &args, clock::now()).await)
    }

    #[tool(
        description = "How long the user still has to work: each monthly goal of each client (or of one client) measured against this month in the user's IANA time zone (always pass the user's zone) — target, tracked, remaining, what is left today, and what each working day after today owes, spread as the app's month plan does over the working days left — and this week's target two ways: catch_up (what the week needs for the month to be back on pace) and even (the month spread evenly over its weeks). Use it to answer \"how long do I have to work (today / this week / this month)?\" with one answer per goal. Pass month (YYYY-MM) for a month gone by: whether each goal was reached, and by how much it fell short or went over. A goal's label may be empty.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn get_goal_progress(
        &self,
        Parameters(args): Parameters<GoalProgressArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(goals::progress(&self.pool, &user, &args, clock::now()).await)
    }

    #[tool(
        description = "The time entries between two dates (inclusive, YYYY-MM-DD; at most 31 days) in the user's IANA time zone (always pass the user's zone): when each started and ended, its task, project, client and note, and a total per day. Use it for \"what did I do yesterday?\", stand-ups and timesheets.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn get_day_log(
        &self,
        Parameters(args): Parameters<DayLogArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(daylog::log(&self.pool, &user, &args, clock::now()).await)
    }

    #[tool(
        description = "Add time the user forgot to track (\"I worked 2 h on the invoice this morning\"): a finished entry on a task, from start to end or for duration_minutes, in the user's IANA time zone (always pass the user's zone). Nothing may end in the future or last over 24 h. Warns when it overlaps other entries or lands in a month already invoiced; the entry is saved either way, as in the app.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn add_time_entry(
        &self,
        Parameters(args): Parameters<AddEntryArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = entries::add(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            &args,
            clock::now(),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Correct a finished time entry (an entry_id from get_day_log): its start, end or length, its note, or the task it belongs to (\"that entry was 30 min too long\", \"move it to task B\"). Moving either end makes the credited time the new span. A running entry cannot be corrected: stop it first. Warns about overlaps and invoiced months as add_time_entry does.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn update_time_entry(
        &self,
        Parameters(args): Parameters<UpdateEntryArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = entries::update(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            &args,
            clock::now(),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Delete a finished time entry (an entry_id from get_day_log), in every app, as deleting it in the app does. Confirm with the user first. A running entry cannot be deleted: stop it first. Warns when the entry was in a month already invoiced.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn delete_time_entry(
        &self,
        Parameters(args): Parameters<DeleteEntryArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = entries::delete(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            &args,
            clock::now(),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Money per client and month (default this month), in the user's IANA time zone (always pass the user's zone): tracked time, the amount as the app's month report and its Lexware invoice export bill it (each task's rate, else its project's, client's or workspace's; time rounded to 1/100 h per task), net / tax / gross from the client's tax type, what of it is on tasks marked non-billable, and whether the month was already exported as an invoice, with that export's total. Amounts are in cents of the client's currency. Finished entries only.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn get_earnings(
        &self,
        Parameters(args): Parameters<EarningsArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        respond(earnings::earnings(&self.pool, &user, &args, clock::now()).await)
    }

    #[tool(
        description = "Make a day a working day or a day off in the month plan (\"I'm off Friday\"). Days are Monday to Friday unless switched; get_goal_progress spreads what is left over the working days, so this changes what each day owes.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn set_working_day(
        &self,
        Parameters(args): Parameters<SetWorkingDay>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = user(&ctx)?;
        let outcome = workdays::set(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            &args.date,
            args.working,
        )
        .await;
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
        let running = reads::running_credit(&self.pool, user, clock::now()).await?;
        let ids: Vec<String> = rows.iter().map(|r| r.id.clone()).collect();
        let mut links: HashMap<String, Vec<reads::LinkRow>> = HashMap::new();
        for link in reads::links(&self.pool, user, &ids).await? {
            links.entry(link.task_id.clone()).or_default().push(link);
        }
        let rows: Vec<Value> = rows
            .into_iter()
            .map(|row| {
                let ms = row.finished_ms + running.get(&row.id).copied().unwrap_or(0);
                let mut out = json!(row);
                out["tracked_minutes"] = json!(minutes(ms));
                out["tracked_hm"] = json!(hm(ms));
                out["links"] = json!(links.remove(&row.id).unwrap_or_default());
                out
            })
            .collect();
        Ok(json!(rows))
    }
}

const INSTRUCTIONS: &str = "Time tracking: clients and their monthly goals, projects, tasks and their linked issues, timers, breaks, tracked time and its corrections, earnings and invoices, and the working days of the signed-in user. Ids come from the list tools. Times are ISO 8601; durations are given in minutes and as h:mm, money in cents of the client's currency.";

#[tool_handler]
#[prompt_handler]
impl ServerHandler for Tools {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(
            ServerCapabilities::builder()
                .enable_tools()
                .enable_prompts()
                .build(),
        )
        .with_server_info(
            Implementation::new(env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION"))
                .with_title("Time tracker"),
        )
        .with_instructions(INSTRUCTIONS)
    }
}
