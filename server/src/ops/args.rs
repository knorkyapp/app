//! The arguments of each operation, as the MCP tools and the REST API take
//! them. The doc comments are the parameters' descriptions in both.

use super::tasks;

pub use super::agent_work::AgentWorkReport;
pub use super::daylog::DayLogArgs;
pub use super::earnings::EarningsArgs;
pub use super::entries::{AddEntryArgs, DeleteEntryArgs, UpdateEntryArgs};
pub use super::goals::GoalProgressArgs;
pub use super::leases::KeepTimers;
pub use super::totals::TotalsArgs;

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
    /// Only the task with this number in the project (the #12 people use);
    /// needs project_id. Finds the task whether open or done unless status
    /// is given.
    pub number: Option<i64>,
    /// "open" (default), "done" or "all". With number, the default is "all".
    pub status: Option<String>,
    /// Case-insensitive text the title must contain.
    pub search: Option<String>,
    /// Only tasks linked to this issue: its key (LIN-123, repo#42,
    /// owner/repo#42) or URL, case-insensitive.
    pub issue: Option<String>,
    /// Only tasks of this type: "timed" (they hold tracked time) or "todo"
    /// (checklist items without time); default both.
    pub task_type: Option<String>,
    /// Only tasks due on or before this day (YYYY-MM-DD); pass today for
    /// the ones overdue or due today. Tasks without a due date are left out.
    pub due_by: Option<String>,
    /// The order: "own" (the user's own order, the default), "due" (soonest
    /// due date first, tasks without one last), "last_worked" (most recently
    /// worked first), "created" (newest first) or "title" (A–Z). Ties keep
    /// the own order.
    pub sort: Option<String>,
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
    /// "timed" (holds tracked time) or "todo" (a checklist item that holds
    /// none and cannot change later); default the project's default type.
    pub task_type: Option<String>,
    /// The day it is due, YYYY-MM-DD in the user's calendar; default none.
    pub due_date: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct ListTags {
    /// Also list archived tags; default false.
    pub include_archived: Option<bool>,
    /// Only the tags of this workspace (an id from list_workspaces).
    pub workspace_id: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct CreateTag {
    /// The tag's name, 1–200 characters; unique in its workspace, in any
    /// case, archived tags included.
    pub name: String,
    /// Its colour as #rrggbb; default #3257e8.
    pub color: Option<String>,
    /// The workspace it belongs to (an id from list_workspaces); needed
    /// only when the account has several.
    pub workspace_id: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct TaskTag {
    /// The task (an id from list_tasks).
    pub task_id: String,
    /// The tag (an id from list_tags), of the task's workspace.
    pub tag_id: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct GetTask {
    /// The task (an id from list_tasks).
    pub task_id: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct SetTaskNotes {
    /// The task whose notes to replace (an id from list_tasks).
    pub task_id: String,
    /// The task's notes, at most 10 000 characters, replacing the ones it
    /// has; "" clears them.
    pub notes: String,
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
    /// What happens to the time of the other running timers; default
    /// "split".
    pub mode: Option<StartMode>,
    /// The flag `mode` replaced, still read for clients that send it:
    /// true is "split", false is "only". Left out of the schema.
    #[schemars(skip)]
    pub keep_others_running: Option<bool>,
}

/// How `start_timer` treats the timers already running.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum StartMode {
    /// Keep the other timers running and share the time evenly between all
    /// running timers: two timers that run for one hour get 30 minutes each.
    Split,
    /// Only this task gets the time from now on: every other running
    /// timer stops, in every app.
    Only,
}

impl StartTimer {
    /// Whether the other running timers keep running. Without a `mode`
    /// (or the old flag) they do: nothing is stopped unless asked for.
    pub fn keeps_others(&self) -> bool {
        match (self.mode, self.keep_others_running) {
            (Some(mode), _) => mode == StartMode::Split,
            (None, Some(keep)) => keep,
            (None, None) => true,
        }
    }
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
    /// The day's own time in whole minutes (1 to 1440), only with working:
    /// true. The month plan then asks this day for exactly that and spreads
    /// the rest of the goal over the other working days. Leave it out to
    /// spread the goal over this day too, which also takes an own time away.
    #[serde(default)]
    pub minutes: Option<i64>,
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

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct DeleteTask {
    /// The task to delete (an id from list_tasks). It must hold no tracked
    /// time and no running timer.
    pub task_id: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct SetDueDate {
    /// The task to date (an id from list_tasks).
    pub task_id: String,
    /// The day it is due, YYYY-MM-DD in the user's calendar; null or left
    /// out clears the date.
    pub due_date: Option<String>,
}

/// A field that tells "left out" (`None`) from "null" (`Some(None)`).
fn given<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::Deserialize<'de>,
{
    serde::Deserialize::deserialize(d).map(Some)
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct CreateClient {
    /// The client's name, 1–200 characters.
    pub name: String,
    /// Its colour as #rrggbb; default #3257e8.
    pub color: Option<String>,
    /// What an hour for it is worth, in cents of its currency; none when
    /// left out.
    pub hourly_rate_cents: Option<i64>,
    /// Its currency as a three-letter code; default EUR.
    pub currency: Option<String>,
    /// The workspace it belongs to (an id from list_workspaces); needed
    /// only when the account has several.
    pub workspace_id: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct UpdateClient {
    /// The client to change (an id from list_clients).
    pub client_id: String,
    /// A new name, 1–200 characters.
    pub name: Option<String>,
    /// A new colour as #rrggbb.
    pub color: Option<String>,
    /// A new hourly rate in cents; null clears it. Left out, it stays.
    #[serde(default, deserialize_with = "given")]
    pub hourly_rate_cents: Option<Option<i64>>,
    /// A new currency as a three-letter code.
    pub currency: Option<String>,
    /// true archives the client, false brings it back.
    pub archived: Option<bool>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct CreateProject {
    /// The project's name, 1–200 characters.
    pub name: String,
    /// The client it is for (an id from list_clients); none when left out.
    pub client_id: Option<String>,
    /// Its colour as #rrggbb; default #3257e8.
    pub color: Option<String>,
    /// What an hour on it is worth, in cents of its client's currency;
    /// none when left out, and then the client's rate counts.
    pub hourly_rate_cents: Option<i64>,
    /// The type its new tasks get when none is asked for: timed (the
    /// default) or todo.
    pub default_task_type: Option<String>,
    /// The workspace it belongs to (an id from list_workspaces); needed
    /// only for a project without a client when the account has several.
    pub workspace_id: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct UpdateProject {
    /// The project to change (an id from list_projects).
    pub project_id: String,
    /// A new name, 1–200 characters.
    pub name: Option<String>,
    /// A new colour as #rrggbb.
    pub color: Option<String>,
    /// Another client of the same workspace; null takes the project off
    /// its client. Left out, it stays.
    #[serde(default, deserialize_with = "given")]
    pub client_id: Option<Option<String>>,
    /// A new hourly rate in cents; null clears it. Left out, it stays.
    #[serde(default, deserialize_with = "given")]
    pub hourly_rate_cents: Option<Option<i64>>,
    /// The type its new tasks get: timed or todo.
    pub default_task_type: Option<String>,
    /// true archives the project, false brings it back.
    pub archived: Option<bool>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct ListNotes {
    /// Only notes of this client (an id from list_clients). Notes of the
    /// client's projects are not among them.
    pub client_id: Option<String>,
    /// Only notes of this project (an id from list_projects).
    pub project_id: Option<String>,
    /// Case-insensitive text the title or the text must contain. An
    /// encrypted note's text is never searched, only its title.
    pub search: Option<String>,
    /// Only notes about this day or later, YYYY-MM-DD.
    pub from: Option<String>,
    /// Only notes about this day or earlier, YYYY-MM-DD.
    pub to: Option<String>,
    /// At most this many notes, 1–200; default 50.
    pub limit: Option<i64>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct GetNote {
    /// The note to read (an id from list_notes).
    pub note_id: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct CreateNote {
    /// The note's title, 1–200 characters.
    pub title: String,
    /// Its text in Markdown, at most 200 KB; default empty.
    pub text: Option<String>,
    /// The day the note is about, YYYY-MM-DD in the user's calendar;
    /// usually today.
    pub note_date: String,
    /// The client it is about (an id from list_clients); not with
    /// project_id. Default none.
    pub client_id: Option<String>,
    /// The project it is about (an id from list_projects); not with
    /// client_id. Default none.
    pub project_id: Option<String>,
    /// The workspace it belongs to (an id from list_workspaces); needed
    /// only for a note of no client or project when the account has several.
    pub workspace_id: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct UpdateNote {
    /// The note to change (an id from list_notes).
    pub note_id: String,
    /// A new title, 1–200 characters.
    pub title: Option<String>,
    /// New text in Markdown, at most 200 KB, replacing the old text. Read it
    /// with get_note first and send the whole text, with base_rev; to only
    /// add to the end, use append_to_note. Refused for an encrypted note.
    pub text: Option<String>,
    /// The text_rev get_note answered for the text this change was made on;
    /// needed with text. Refused when the note's text changed since, so a
    /// change made in the app is never overwritten: read it again then.
    pub base_rev: Option<String>,
    /// A new day the note is about, YYYY-MM-DD.
    pub note_date: Option<String>,
    /// Put the note on this client (it leaves its project); null takes it
    /// off its client. Left out, it stays.
    #[serde(default, deserialize_with = "given")]
    pub client_id: Option<Option<String>>,
    /// Put the note on this project (it leaves its client); null takes it
    /// off its project. Left out, it stays.
    #[serde(default, deserialize_with = "given")]
    pub project_id: Option<Option<String>>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct AppendNote {
    /// The note to add to (an id from list_notes). An encrypted note is
    /// refused.
    pub note_id: String,
    /// The Markdown to add, starting on a new line after the note's text.
    /// Only the new part, not the text the note already has. The note stays
    /// at most 200 KB.
    pub text: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct DeleteNote {
    /// The note to delete (an id from list_notes). An encrypted note is
    /// refused.
    pub note_id: String,
}
