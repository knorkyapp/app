//! Every REST route in one table: the router is built from it and the
//! OpenAPI document describes it, so the two cannot drift apart. Each row
//! names the MCP tools it stands for.

use axum::routing::{delete, get, patch, post, put, MethodRouter};
use serde_json::{json, Value};

use super::{openapi::schema, reads, writes};
use crate::ops::args::*;
use crate::AppState;

/// Where a route's arguments come from, as a JSON schema of their struct.
/// Path parameters (`{task_id}` …) are left out of it in the document.
pub enum Input {
    Nothing,
    Query(fn() -> Value),
    Body(fn() -> Value),
}

pub struct Route {
    pub method: &'static str,
    /// Below `/api/v1`, with path parameters as `{name}`.
    pub path: &'static str,
    /// The MCP tools this route does what they do.
    pub tools: &'static [&'static str],
    pub summary: &'static str,
    /// What a success answers.
    pub answer: &'static str,
    pub input: Input,
    pub example: fn() -> Value,
    pub handler: fn() -> MethodRouter<AppState>,
}

/// The routes, in the order the document lists them.
pub fn routes() -> Vec<Route> {
    vec![
        Route {
            method: "GET",
            path: "/clients",
            tools: &["list_clients"],
            summary: "List the clients, ordered by name.",
            answer: "The clients: id, name, archived.",
            input: Input::Query(schema::<ListClients>),
            example: || json!([{"id": "c1", "name": "Acme", "archived": false}]),
            handler: || get(reads::clients),
        },
        Route {
            method: "POST",
            path: "/clients",
            tools: &["create_client"],
            summary: "Create a client. The plan's limit on clients applies.",
            answer: "The new client.",
            input: Input::Body(schema::<CreateClient>),
            example: || json!({"client": {"id": "c2", "name": "Globex", "color": "#3257e8", "hourly_rate_cents": 9000, "currency": "EUR", "workspace_id": "w1", "archived": false}}),
            handler: || post(writes::create_client),
        },
        Route {
            method: "PATCH",
            path: "/clients/{client_id}",
            tools: &["update_client"],
            summary: "Change a client's name, colour, hourly rate, currency, or archive it. A null hourly_rate_cents clears the rate.",
            answer: "The client as it is now.",
            input: Input::Body(schema::<UpdateClient>),
            example: || json!({"client": {"id": "c2", "name": "Globex Inc.", "color": "#3257e8", "hourly_rate_cents": null, "currency": "EUR", "workspace_id": "w1", "archived": false}}),
            handler: || patch(writes::update_client),
        },
        Route {
            method: "GET",
            path: "/projects",
            tools: &["list_projects"],
            summary: "List the projects, ordered by name, optionally of one client.",
            answer: "The projects: id, name, client_id, client, archived.",
            input: Input::Query(schema::<ListProjects>),
            example: || {
                json!([{"id": "p1", "name": "Website", "client_id": "c1", "client": "Acme", "archived": false}])
            },
            handler: || get(reads::projects),
        },
        Route {
            method: "GET",
            path: "/workspaces",
            tools: &["list_workspaces"],
            summary: "List the workspaces. Tags and clients belong to one; most accounts have one.",
            answer: "The workspaces: id, name, archived.",
            input: Input::Nothing,
            example: || json!([{"id": "w1", "name": "My workspace", "archived": false}]),
            handler: || get(reads::workspaces),
        },
        Route {
            method: "GET",
            path: "/tags",
            tools: &["list_tags"],
            summary: "List the tags, ordered by name.",
            answer: "The tags: id, name, color, workspace_id, archived.",
            input: Input::Query(schema::<ListTags>),
            example: || json!([{"id": "g1", "name": "Urgent", "color": "#d23b3b", "workspace_id": "w1", "archived": false}]),
            handler: || get(reads::tag_list),
        },
        Route {
            method: "POST",
            path: "/tags",
            tools: &["create_tag"],
            summary: "Create a tag with a name new to its workspace.",
            answer: "The new tag.",
            input: Input::Body(schema::<CreateTag>),
            example: || json!({"tag": {"id": "g2", "name": "Waiting", "color": "#3257e8", "workspace_id": "w1", "archived": false}}),
            handler: || post(writes::create_tag),
        },
        Route {
            method: "PUT",
            path: "/tasks/{task_id}/tags/{tag_id}",
            tools: &["tag_task"],
            summary: "Put a tag on a task. No body.",
            answer: "The task, the tag, and whether anything changed.",
            input: Input::Nothing,
            example: || json!({"task_id": "t1", "tag": {"id": "g1", "name": "Urgent"}, "changed": true}),
            handler: || put(writes::tag_task),
        },
        Route {
            method: "DELETE",
            path: "/tasks/{task_id}/tags/{tag_id}",
            tools: &["untag_task"],
            summary: "Take a tag off a task.",
            answer: "The task, the tag, and whether anything changed.",
            input: Input::Nothing,
            example: || json!({"task_id": "t1", "tag": {"id": "g1", "name": "Urgent"}, "changed": true}),
            handler: || delete(writes::untag_task),
        },
        Route {
            method: "GET",
            path: "/tasks",
            tools: &["list_tasks"],
            summary: "List tasks with their type (timed or to-do), due date, project, client, running state, estimate, tracked time and linked issues. Open tasks by default, at most 50.",
            answer: "The tasks, newest first.",
            input: Input::Query(schema::<ListTasks>),
            example: || {
                json!([{"id": "t1", "title": "Write invoice", "done": false, "task_type": "timed", "due_date": null, "running": false,
                        "project_id": "p1", "project": "Website", "client": "Acme",
                        "tracked_minutes": 90, "tracked_seconds": 5400, "tracked_hm": "1:30", "links": []}])
            },
            handler: || get(reads::tasks),
        },
        Route {
            method: "POST",
            path: "/tasks",
            tools: &["create_task"],
            summary: "Create a task at the top of a project, optionally linked to a Linear or GitHub issue.",
            answer: "The new task; due_date is null when it has none.",
            input: Input::Body(schema::<CreateTask>),
            example: || json!({"task": {"id": "t2", "title": "Fix the footer", "project_id": "p1", "project": "Website", "done": false, "due_date": null}}),
            handler: || post(writes::create_task),
        },
        Route {
            method: "GET",
            path: "/tasks/{task_id}",
            tools: &["get_task"],
            summary: "One task as GET /tasks lists it, and its notes.",
            answer: "The task with its notes.",
            input: Input::Nothing,
            example: || {
                json!({"task": {"id": "t1", "title": "Write invoice", "done": false, "task_type": "timed", "due_date": null, "running": false,
                        "project_id": "p1", "project": "Website", "client": "Acme",
                        "tracked_minutes": 90, "tracked_seconds": 5400, "tracked_hm": "1:30", "links": [],
                        "notes": "Send it by Friday."}})
            },
            handler: || get(reads::task),
        },
        Route {
            method: "PATCH",
            path: "/tasks/{task_id}",
            tools: &["rename_task", "set_task_done", "set_due_date", "set_task_notes"],
            summary: "Rename a task, mark it done (stopping its timer) or open again, set or clear its due date, or replace its notes; several at once go in that order.",
            answer: "The task as the last change left it (title, done, due_date: null when it has none; notes when they changed), and any timer that marking it done stopped.",
            input: Input::Body(schema::<writes::TaskPatch>),
            example: || {
                json!({"task": {"id": "t1", "title": "Write invoice", "done": true, "due_date": "2026-10-31"}, "stopped": []})
            },
            handler: || patch(writes::patch_task),
        },
        Route {
            method: "DELETE",
            path: "/tasks/{task_id}",
            tools: &["delete_task"],
            summary: "Delete a task or to-do for good, in every app. A task that holds tracked time or a running timer is refused.",
            answer: "The task that was deleted.",
            input: Input::Query(schema::<DeleteTask>),
            example: || {
                json!({"deleted": {"id": "t1", "title": "Buy nappies", "project_id": "p1",
                        "project": "Home", "task_type": "todo"}})
            },
            handler: || delete(writes::delete_task),
        },
        Route {
            method: "GET",
            path: "/timers",
            tools: &["get_running_timers"],
            summary: "What runs now: each running timer and who started it (\"app\", \"api\" or \"ai_assistant\"), and the running break.",
            answer: "The running timers and the break, if any.",
            input: Input::Nothing,
            example: || {
                json!({"running": [{"entry_id": "e1", "task_id": "t1", "task": "Write invoice",
                        "project": "Website", "started_at": "2026-10-27T08:00:00.000Z",
                        "minutes": 25, "hm": "0:25", "seconds": 1500, "started_by": "api"}], "break": null})
            },
            handler: || get(reads::timers),
        },
        Route {
            method: "POST",
            path: "/timers",
            tools: &["start_timer"],
            summary: "Start tracking time on a task. mode \"split\" (the default) keeps the other timers and shares the time evenly between them; \"only\" stops every other running timer. Ends a running break; reopens a done task.",
            answer: "What it started and what it stopped.",
            input: Input::Body(schema::<StartTimer>),
            example: || json!({"started": {"task_id": "t1", "task": "Write invoice", "started_at": "2026-10-27T08:00:00.000Z"}, "stopped": [], "break_ended": null}),
            handler: || post(writes::start_timer),
        },
        Route {
            method: "POST",
            path: "/timers/stop",
            tools: &["stop_all_timers"],
            summary: "Stop every running timer on the account, in every app. No body.",
            answer: "What it stopped and how long each ran.",
            input: Input::Nothing,
            example: || json!({"stopped": [{"task_id": "t1", "task": "Write invoice", "minutes": 25, "hm": "0:25"}]}),
            handler: || post(writes::stop_all_timers),
        },
        Route {
            method: "POST",
            path: "/timers/{task_id}/stop",
            tools: &["stop_timer"],
            summary: "Stop a task's running timer, in whichever app it runs, optionally noting what was done.",
            answer: "What it stopped and how long each ran.",
            input: Input::Body(schema::<StopTimer>),
            example: || json!({"stopped": [{"task_id": "t1", "task": "Write invoice", "minutes": 25, "hm": "0:25"}]}),
            handler: || post(writes::stop_timer),
        },
        Route {
            method: "POST",
            path: "/break",
            tools: &["start_break"],
            summary: "Start a break: stops every running timer and records the break. A running break is joined. Refused while breaks are switched off in the app.",
            answer: "When the break started and what it stopped.",
            input: Input::Body(schema::<StartBreak>),
            example: || json!({"break_started_at": "2026-10-27T12:00:00.000Z", "stopped": []}),
            handler: || post(writes::start_break),
        },
        Route {
            method: "DELETE",
            path: "/break",
            tools: &["end_break"],
            summary: "End the running break. A break started through the API brings back the timers it stopped, unless resume is false.",
            answer: "How long the break was and what was resumed.",
            input: Input::Query(schema::<EndBreak>),
            example: || {
                json!({"ended": true, "break_started_at": "2026-10-27T12:00:00.000Z",
                        "break_ended_at": "2026-10-27T12:30:00.000Z", "minutes": 30, "hm": "0:30",
                        "resumed": [{"task_id": "t1", "task": "Write invoice"}]})
            },
            handler: || delete(writes::end_break),
        },
        Route {
            method: "GET",
            path: "/reports/totals",
            tools: &["get_time_totals"],
            summary: "Tracked time between two dates (inclusive) in the given time zone, grouped by task, project (default), client or day.",
            answer: "The total and one row per group.",
            input: Input::Query(schema::<TotalsArgs>),
            example: || json!({"from_date": "2026-10-01", "to_date": "2026-10-31", "timezone": "Europe/Berlin", "group_by": "project", "total_minutes": 480, "total_hm": "8:00", "groups": []}),
            handler: || get(reads::totals),
        },
        Route {
            method: "GET",
            path: "/reports/goals",
            tools: &["get_goal_progress"],
            summary: "Each client's monthly goal against this month (or a month gone by): target, tracked, remaining, today's share and this week's target.",
            answer: "One entry per goal.",
            input: Input::Query(schema::<GoalProgressArgs>),
            example: || json!({"month": "2026-10", "timezone": "Europe/Berlin", "today": "2026-10-27", "clients": []}),
            handler: || get(reads::goals),
        },
        Route {
            method: "GET",
            path: "/reports/earnings",
            tools: &["get_earnings"],
            summary: "Money per client and month, as the app's month report bills it; amounts in cents of the client's currency.",
            answer: "One entry per client and month.",
            input: Input::Query(schema::<EarningsArgs>),
            example: || json!({"from_month": "2026-10", "to_month": "2026-10", "timezone": "Europe/Berlin", "months": []}),
            handler: || get(reads::earnings),
        },
        Route {
            method: "GET",
            path: "/entries",
            tools: &["get_day_log"],
            summary: "The time entries between two dates (at most 31 days) in the given time zone, with a total per day.",
            answer: "The days and their entries.",
            input: Input::Query(schema::<DayLogArgs>),
            example: || json!({"from_date": "2026-10-27", "to_date": "2026-10-27", "timezone": "Europe/Berlin", "days": [], "total_minutes": 0, "total_hm": "0:00"}),
            handler: || get(reads::day_log),
        },
        Route {
            method: "POST",
            path: "/entries",
            tools: &["add_time_entry"],
            summary: "Add a finished entry from start to end or for duration_minutes. Warns about overlaps and invoiced months; saved either way.",
            answer: "The new entry and any warnings.",
            input: Input::Body(schema::<AddEntryArgs>),
            example: || json!({"entry": {"entry_id": "e2", "task_id": "t1", "minutes": 120, "hm": "2:00"}, "warnings": []}),
            handler: || post(writes::add_entry),
        },
        Route {
            method: "PATCH",
            path: "/entries/{entry_id}",
            tools: &["update_time_entry"],
            summary: "Correct a finished entry: its start, end or length, note, or task. A running entry cannot be corrected.",
            answer: "The corrected entry and any warnings.",
            input: Input::Body(schema::<UpdateEntryArgs>),
            example: || json!({"entry": {"entry_id": "e2", "task_id": "t1", "minutes": 90, "hm": "1:30"}, "warnings": []}),
            handler: || patch(writes::update_entry),
        },
        Route {
            method: "DELETE",
            path: "/entries/{entry_id}",
            tools: &["delete_time_entry"],
            summary: "Delete a finished entry, in every app. A running entry cannot be deleted.",
            answer: "What was deleted and any warnings.",
            input: Input::Query(schema::<DeleteEntryArgs>),
            example: || json!({"deleted": {"entry_id": "e2", "task_id": "t1"}, "warnings": []}),
            handler: || delete(writes::delete_entry),
        },
        Route {
            method: "PUT",
            path: "/working-days/{date}",
            tools: &["set_working_day"],
            summary: "Make a day (YYYY-MM-DD) a working day or a day off in the month plan, or give a working day its own time.",
            answer: "The day, whether it is a working day now, its own time, and whether that changed.",
            input: Input::Body(schema::<SetWorkingDay>),
            example: || json!({"date": "2026-12-24", "working": true, "minutes": 240, "changed": true}),
            handler: || put(writes::set_working_day),
        },
        Route {
            method: "POST",
            path: "/agent-work",
            tools: &["record_agent_work"],
            summary: "For a coding agent's add-on: record the totals so far of one agent session on a task and day. Each counter only ever rises, so a report sent twice or late changes nothing. Not the user's working time.",
            answer: "The row's id and its working time and turns as stored now.",
            input: Input::Body(schema::<AgentWorkReport>),
            example: || json!({"id": "aw:claude-code:2026-10-30:t1:5f0c", "work_ms": 600000, "turns": 4}),
            handler: || post(writes::record_agent_work),
        },
    ]
}
