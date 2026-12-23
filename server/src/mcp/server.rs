//! The MCP tools. One `Tools` value per request (the service is stateless);
//! each tool reads the caller from the request parts the auth gate filled.

use std::sync::Arc;

use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::*;
use rmcp::service::RequestContext;
use rmcp::{
    prompt_handler, tool, tool_handler, tool_router, ErrorData as McpError, RoleServer,
    ServerHandler,
};
use serde_json::Value;
use sqlx::PgPool;

use super::answer;
use super::auth::McpUser;
use crate::capabilities::Capabilities;
use crate::ops::args::*;
use crate::ops::channel::Channel;
use crate::ops::daylog;
use crate::ops::earnings;
use crate::ops::entries;
use crate::ops::error::OpError;
use crate::ops::goals;
use crate::ops::totals;
use crate::ops::{access, agent_work, breaks, clock, leases, lists, tasks, timers, workdays};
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

/// One tool's work: its JSON answer, or why not.
pub(super) type Outcome = Result<Value, OpError>;

pub(super) fn respond(outcome: Outcome) -> Result<CallToolResult, McpError> {
    match outcome {
        Ok(value) => answer::ok(value),
        Err(err) => answer::fail(err),
    }
}

#[tool_router(vis = "pub(crate)")]
impl Tools {
    #[tool(
        description = "List the user's clients (id, name, archived), ordered by name. Archived clients only when include_archived is true.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn list_clients(
        &self,
        Parameters(args): Parameters<ListClients>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(lists::clients(&self.pool, &user, args).await)
    }

    #[tool(
        description = "List the user's projects (id, name, client_id, client name, archived), ordered by name, optionally only those of one client. Archived projects only when include_archived is true.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn list_projects(
        &self,
        Parameters(args): Parameters<ListProjects>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(lists::projects(&self.pool, &user, args).await)
    }

    #[tool(
        description = "List the user's tasks with their project and client, whether each is running, its estimate, the time tracked on it in all, and the Linear / GitHub issues it is linked to. Defaults to open tasks, at most 50. Pass issue (e.g. LIN-123 or owner/repo#42) to find the tasks linked to an issue; an issue may be linked to several tasks. To find \"#3\" in a project, pass project_id and number: 3; it is found whether open or done unless you pass status. Pass task_type todo for the to-dos only, or timed for the tasks that hold time. Each task has its due_date (YYYY-MM-DD) or null; pass due_by (a day, e.g. today in the user's zone) for the tasks overdue or due by then.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn list_tasks(
        &self,
        Parameters(args): Parameters<ListTasks>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(lists::tasks(&self.pool, &user, args).await)
    }

    #[tool(
        description = "Create a task at the top of a project, optionally linked to the Linear or GitHub issue it is for (an issue may be linked to several tasks: check list_tasks with issue first, to work on a task that already holds it). Answers with a warning naming the other tasks when other tasks hold the issue too. Task type: timed (the default of the project) holds tracked time; todo is a checklist item that holds none, and cannot be changed later. Give due_date (YYYY-MM-DD) for the day it is due. Returns the new task's id and its number (#12 in its project).",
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
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = tasks::create(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args.project_id,
            &args.title,
            args.notes.as_deref(),
            args.link.as_ref(),
            args.task_type.as_deref(),
            args.due_date.as_deref(),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Give a task a new title.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn rename_task(
        &self,
        Parameters(args): Parameters<RenameTask>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = tasks::rename(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args.task_id,
            &args.title,
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Start tracking time on a task. mode \"split\" (the default) keeps the other running timers and shares the time evenly between all running timers: two timers that run for one hour get 30 minutes each. mode \"only\" STOPS every other running timer on the account (in every app), so only this task gets the time. Use split unless the user asks for only: \"too\", \"also\", \"add\", \"in parallel\" and \"split\" all mean split; \"instead\", \"only this\" and \"stop the others\" mean only. If the user's words leave it unclear whether the other timers should stop, ask the user first. Ends a running break and reopens the task if it was done. Returns what it started and what it stopped.",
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
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = timers::start(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args.task_id,
            args.note.as_deref(),
            args.keeps_others(),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Stop a task's running timer, in whichever app it runs, optionally noting what was done. Returns what it stopped and how long each ran.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn stop_timer(
        &self,
        Parameters(args): Parameters<StopTimer>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = timers::stop_task(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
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
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn stop_all_timers(
        &self,
        Parameters(_): Parameters<NoArguments>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(
            timers::stop_all(
                &self.pool,
                &self.columns,
                &self.default_capabilities,
                &user,
                Channel::Assistant,
            )
            .await,
        )
    }

    #[tool(
        description = "What runs now: each running timer's task and project, when it started, the time credited so far, and whether the AI assistant or an app started it; and the running break, if the user is on one.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn get_running_timers(
        &self,
        Parameters(_): Parameters<NoArguments>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(timers::running(&self.pool, &user, clock::now()).await)
    }

    #[tool(
        description = "Start a break (\"I'm taking lunch\"): stops every running timer on the account, in every app, and records the break. A break already running is joined. end_break, or starting a timer, ends it. Only while the user has breaks switched on in the app (Settings, Tracking); otherwise refused: stop the timers instead.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn start_break(
        &self,
        Parameters(args): Parameters<StartBreak>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = breaks::start(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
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
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let resume = args.resume.unwrap_or(true);
        respond(
            breaks::end(
                &self.pool,
                &self.columns,
                &self.default_capabilities,
                &user,
                Channel::Assistant,
                resume,
            )
            .await,
        )
    }

    #[tool(
        description = "Mark a task done, or open again. Marking a task done stops its running timer first, as the app does.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn set_task_done(
        &self,
        Parameters(args): Parameters<SetTaskDone>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = tasks::set_done(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args.task_id,
            args.done,
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Set the day a task or to-do is due (YYYY-MM-DD, in the user's calendar: work out \"Friday\" from today in the user's zone), or clear it with due_date null. A due date does not move the task in the app's list.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn set_due_date(
        &self,
        Parameters(args): Parameters<SetDueDate>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = tasks::set_due_date(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args.task_id,
            args.due_date.as_deref(),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Delete a task or to-do for good, in every app, as deleting it in the app does: its tags and issue links go with it, and its subtasks move up to where it was. Confirm with the user first. A task that holds tracked time or a running timer is refused: to keep the time, mark it done with set_task_done instead.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = false,
            open_world_hint = false
        )
    )]
    async fn delete_task(
        &self,
        Parameters(args): Parameters<DeleteTask>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = tasks::delete(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args.task_id,
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Tracked time between two dates (inclusive, YYYY-MM-DD) in the user's IANA time zone (e.g. Europe/Berlin — always pass the user's zone). An entry counts on the day it started, as in the app. Group by task, project (default), client or day.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn get_time_totals(
        &self,
        Parameters(args): Parameters<TotalsArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(totals::totals(&self.pool, &user, &args, clock::now()).await)
    }

    #[tool(
        description = "How long the user still has to work: each monthly goal of each client (or of one client) measured against this month in the user's IANA time zone (always pass the user's zone) — target, tracked, remaining, what is left today, and what each working day after today owes, spread as the app's month plan does over the working days left — and this week's target two ways: catch_up (what the week needs for the month to be back on pace) and even (the month spread evenly over its weeks). Use it to answer \"how long do I have to work (today / this week / this month)?\" with one answer per goal. Read today_left together with today_is_working_day: on a day off today_left is 0:00 because nothing is owed today, not because the goal is met; what is still owed is in remaining and per_day_after_today. Pass month (YYYY-MM) for a month gone by: whether each goal was reached, and by how much it fell short or went over. A goal's label may be empty.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn get_goal_progress(
        &self,
        Parameters(args): Parameters<GoalProgressArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(goals::progress(&self.pool, &user, &args, clock::now()).await)
    }

    #[tool(
        description = "The time entries between two dates (inclusive, YYYY-MM-DD; at most 31 days) in the user's IANA time zone (always pass the user's zone): when each started and ended, its task, project, client and note, and a total per day. Use it for \"what did I do yesterday?\", stand-ups and timesheets.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn get_day_log(
        &self,
        Parameters(args): Parameters<DayLogArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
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
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = entries::add(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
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
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn update_time_entry(
        &self,
        Parameters(args): Parameters<UpdateEntryArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = entries::update(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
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
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = entries::delete(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args,
            clock::now(),
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "Money per client and month (default this month), in the user's IANA time zone (always pass the user's zone): tracked time, the amount as the app's month report and its invoice export bill it (each task's rate, else its project's, client's or workspace's; time rounded to 1/100 h per task), net / tax / gross from the client's tax type, what of it is on tasks marked non-billable, and whether the month was already exported as an invoice, with that export's total. Amounts are in cents of the client's currency. Finished entries only.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            open_world_hint = false
        )
    )]
    async fn get_earnings(
        &self,
        Parameters(args): Parameters<EarningsArgs>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        respond(earnings::earnings(&self.pool, &user, &args, clock::now()).await)
    }

    #[tool(
        description = "Make a day a working day or a day off in the month plan (\"I'm off Friday\"), or give a working day its own time (\"I'll only work 4 hours on Tuesday\": minutes 240). Days are Monday to Friday unless switched; get_goal_progress gives a day with an own time exactly that and spreads what is left over the other working days, so this changes what each day owes. Switching a day without minutes takes its own time away.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn set_working_day(
        &self,
        Parameters(args): Parameters<SetWorkingDay>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = workdays::set(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args.date,
            args.working,
            args.minutes,
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "For a coding agent's add-on only: records the totals so far of the agent's own session on a task and day. Never call it because the user asks; it does not track the user's time.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn record_agent_work(
        &self,
        Parameters(args): Parameters<AgentWorkReport>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = agent_work::record(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            args,
        )
        .await;
        respond(outcome)
    }

    #[tool(
        description = "For a coding agent's add-on only: says that the running timers of these tasks are still in use. Once it has, a timer it stops naming for ten minutes ends by itself, at the last moment it was named. Never call it because the user asks; a timer you started needs no such call.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn keep_timers(
        &self,
        Parameters(args): Parameters<KeepTimers>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, McpError> {
        let user = match self.caller(&ctx).await {
            Ok(user) => user,
            Err(answer) => return answer,
        };
        let outcome = leases::keep(
            &self.pool,
            &self.columns,
            &self.default_capabilities,
            &user,
            Channel::Assistant,
            &args,
            clock::now(),
        )
        .await;
        respond(outcome)
    }
}

impl Tools {
    /// The verified caller, if their plan has the `api` feature; otherwise
    /// the tool's answer saying why not.
    pub(super) async fn caller(
        &self,
        ctx: &RequestContext<RoleServer>,
    ) -> Result<String, Result<CallToolResult, McpError>> {
        let user = user(ctx).map_err(Err)?;
        access::require_api(&self.pool, &self.default_capabilities, &user)
            .await
            .map_err(answer::fail)?;
        Ok(user)
    }
}

const INSTRUCTIONS: &str = "Time tracking and to-dos: clients and their monthly goals, projects, tasks and their linked issues, timers, breaks, tracked time and its corrections, earnings and invoices, the working days, and notes of the signed-in user. A task is timed (it holds tracked time) or a to-do (a checklist item without time, ticked off with set_task_done); its type is set when it is created and never changes. Any task may have a due date: a day (YYYY-MM-DD) in the user's calendar, without a time. A note is Markdown about a day, of a client, a project or neither; an encrypted note's text is sealed with a password only the user's devices know, so it can be neither read nor changed here. Ids come from the list tools. Times are ISO 8601; durations are given in minutes and as h:mm, money in cents of the client's currency.";

#[tool_handler(router = Self::all_tools())]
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
