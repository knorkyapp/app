//! The REST writes: the MCP tools' writing operations, made through the
//! API's own channel. Ids come from the path; the other arguments from a
//! JSON body (none is `{}`), or the query for a `DELETE`.

use std::collections::HashMap;

use axum::extract::{Path, State};
use axum::{Extension, Json};
use serde_json::{Map, Value};

use super::auth::RestUser;
use super::error::RestError;
use super::extract::{merged, only_known, parse, Body, Query};
use crate::ops::args::{
    AddEntryArgs, AgentWorkReport, AppendNote, CreateClient, CreateNote, CreateProject, CreateTag,
    CreateTask, DeleteEntryArgs, DeleteNote, DeleteTask, EndBreak, KeepTimers, SetWorkingDay,
    StartBreak, StartTimer, StopTimer, TaskTag, UpdateClient, UpdateEntryArgs, UpdateNote,
    UpdateProject,
};
use crate::ops::channel::Channel;
use crate::ops::{
    agent_work, breaks, clients, clock, entries, leases, notes, projects, tags, tasks, timers,
    workdays,
};
use crate::AppState;

type Answer = Result<Json<Value>, RestError>;

const CHANNEL: Channel = Channel::Api;

/// `PATCH /tasks/{task_id}`: a new title, done or open again, a due date,
/// new notes, or several (in that order).
#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct TaskPatch {
    /// The new title, 1–500 characters.
    pub title: Option<String>,
    /// true marks the task done (stopping its timer), false open again.
    pub done: Option<bool>,
    /// The day it is due, YYYY-MM-DD in your calendar; null clears it.
    /// Left out, the date stays as it is.
    pub due_date: Option<String>,
    /// The task's notes, at most 10 000 characters, replacing the ones it
    /// has; "" clears them.
    pub notes: Option<String>,
}

/// `create_task`.
pub async fn create_task(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Body(body): Body,
) -> Answer {
    let args: CreateTask = parse(body)?;
    let answer = tasks::create(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        &args.project_id,
        &args.title,
        args.notes.as_deref(),
        args.link.as_ref(),
        args.task_type.as_deref(),
        args.due_date.as_deref(),
    )
    .await?;
    Ok(Json(answer))
}

/// `rename_task`, `set_task_done`, `set_due_date` and `set_task_notes`.
pub async fn patch_task(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(task_id): Path<String>,
    Body(body): Body,
) -> Answer {
    // null clears the date, so "given" is the key being there at all
    let dates = body.get("due_date").is_some();
    let patch: TaskPatch = parse(body)?;
    if patch.title.is_none() && patch.done.is_none() && !dates && patch.notes.is_none() {
        return Err(RestError::BadRequest(
            "give title, done, due_date, notes or several".to_string(),
        ));
    }
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    let mut answer = Value::Null;
    if let Some(title) = &patch.title {
        answer = tasks::rename(pool, columns, default, &user, CHANNEL, &task_id, title).await?;
    }
    if let Some(done) = patch.done {
        answer = tasks::set_done(pool, columns, default, &user, CHANNEL, &task_id, done).await?;
    }
    if dates {
        let day = patch.due_date.as_deref();
        answer = tasks::set_due_date(pool, columns, default, &user, CHANNEL, &task_id, day).await?;
    }
    if let Some(notes) = &patch.notes {
        answer = tasks::set_notes(pool, columns, default, &user, CHANNEL, &task_id, notes).await?;
    }
    Ok(Json(answer))
}

/// `delete_task`; it takes no query parameters.
pub async fn delete_task(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(task_id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Answer {
    only_known::<DeleteTask>(query.keys().map(String::as_str), &["task_id"])?;
    let answer = tasks::delete(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        &task_id,
    )
    .await?;
    Ok(Json(answer))
}

/// `start_timer`.
pub async fn start_timer(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Body(body): Body,
) -> Answer {
    let args: StartTimer = parse(body)?;
    let answer = timers::start(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        &args.task_id,
        args.note.as_deref(),
        args.keeps_others(),
    )
    .await?;
    Ok(Json(answer))
}

/// `stop_timer`.
pub async fn stop_timer(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(task_id): Path<String>,
    Body(body): Body,
) -> Answer {
    let args: StopTimer = merged("task_id", &task_id, body)?;
    let answer = timers::stop_task(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        &args.task_id,
        args.note.as_deref(),
    )
    .await?;
    Ok(Json(answer))
}

/// `stop_all_timers`.
pub async fn stop_all_timers(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
) -> Answer {
    let answer = timers::stop_all(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
    )
    .await?;
    Ok(Json(answer))
}

/// `start_break`.
pub async fn start_break(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Body(body): Body,
) -> Answer {
    let args: StartBreak = parse(body)?;
    let answer = breaks::start(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        args.note.as_deref(),
    )
    .await?;
    Ok(Json(answer))
}

/// `end_break`.
pub async fn end_break(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<EndBreak>,
) -> Answer {
    let answer = breaks::end(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        args.resume.unwrap_or(true),
    )
    .await?;
    Ok(Json(answer))
}

/// `add_time_entry`.
pub async fn add_entry(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Body(body): Body,
) -> Answer {
    let args: AddEntryArgs = parse(body)?;
    let answer = entries::add(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        &args,
        clock::now(),
    )
    .await?;
    Ok(Json(answer))
}

/// `update_time_entry`.
pub async fn update_entry(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(entry_id): Path<String>,
    Body(body): Body,
) -> Answer {
    let args: UpdateEntryArgs = merged("entry_id", &entry_id, body)?;
    let answer = entries::update(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        &args,
        clock::now(),
    )
    .await?;
    Ok(Json(answer))
}

/// `delete_time_entry`; its `timezone` comes as a query parameter.
pub async fn delete_entry(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(entry_id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Answer {
    only_known::<DeleteEntryArgs>(query.keys().map(String::as_str), &["entry_id"])?;
    let query: Map<String, Value> = query
        .into_iter()
        .map(|(name, value)| (name, Value::String(value)))
        .collect();
    let args: DeleteEntryArgs = merged("entry_id", &entry_id, Value::Object(query))?;
    let answer = entries::delete(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        &args,
        clock::now(),
    )
    .await?;
    Ok(Json(answer))
}

/// `set_working_day`.
pub async fn set_working_day(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(date): Path<String>,
    Body(body): Body,
) -> Answer {
    let args: SetWorkingDay = merged("date", &date, body)?;
    let answer = workdays::set(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        &args.date,
        args.working,
        args.minutes,
    )
    .await?;
    Ok(Json(answer))
}

/// `record_agent_work`.
pub async fn record_agent_work(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Body(body): Body,
) -> Answer {
    let report: AgentWorkReport = parse(body)?;
    let answer = agent_work::record(
        &state.pool,
        &state.columns,
        &state.default_capabilities,
        &user,
        CHANNEL,
        report,
    )
    .await?;
    Ok(Json(answer))
}

/// `keep_timers`.
pub async fn keep_timers(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Body(body): Body,
) -> Answer {
    let args: KeepTimers = parse(body)?;
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        leases::keep(pool, columns, default, &user, CHANNEL, &args, clock::now()).await?,
    ))
}

/// `create_tag`.
pub async fn create_tag(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Body(body): Body,
) -> Answer {
    let args: CreateTag = parse(body)?;
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        tags::create(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}

/// `tag_task`: `PUT /tasks/{task_id}/tags/{tag_id}`, no body.
pub async fn tag_task(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path((task_id, tag_id)): Path<(String, String)>,
) -> Answer {
    let args = TaskTag { task_id, tag_id };
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        tags::tag_task(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}

/// `untag_task`: `DELETE /tasks/{task_id}/tags/{tag_id}`.
pub async fn untag_task(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path((task_id, tag_id)): Path<(String, String)>,
) -> Answer {
    let args = TaskTag { task_id, tag_id };
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        tags::untag_task(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}

/// `create_client`.
pub async fn create_client(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Body(body): Body,
) -> Answer {
    let args: CreateClient = parse(body)?;
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        clients::create(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}

/// `update_client`: the client's id comes from the path.
pub async fn update_client(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(client_id): Path<String>,
    Body(body): Body,
) -> Answer {
    let args: UpdateClient = merged("client_id", &client_id, body)?;
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        clients::update(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}

/// `create_project`.
pub async fn create_project(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Body(body): Body,
) -> Answer {
    let args: CreateProject = parse(body)?;
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        projects::create(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}

/// `update_project`: the project's id comes from the path.
pub async fn update_project(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(project_id): Path<String>,
    Body(body): Body,
) -> Answer {
    let args: UpdateProject = merged("project_id", &project_id, body)?;
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        projects::update(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}

/// `create_note`.
pub async fn create_note(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Body(body): Body,
) -> Answer {
    let args: CreateNote = parse(body)?;
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        notes::create(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}

/// `update_note`: the note's id comes from the path.
pub async fn update_note(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(note_id): Path<String>,
    Body(body): Body,
) -> Answer {
    let args: UpdateNote = merged("note_id", &note_id, body)?;
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        notes::update(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}

/// `append_to_note`: the note's id comes from the path.
pub async fn append_to_note(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(note_id): Path<String>,
    Body(body): Body,
) -> Answer {
    let args: AppendNote = merged("note_id", &note_id, body)?;
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    Ok(Json(
        notes::append(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}

/// `delete_note`: the note's id comes from the path.
pub async fn delete_note(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(note_id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Answer {
    only_known::<DeleteNote>(query.keys().map(String::as_str), &["note_id"])?;
    let (pool, columns, default) = (&state.pool, &state.columns, &state.default_capabilities);
    let args = DeleteNote { note_id };
    Ok(Json(
        notes::delete(pool, columns, default, &user, CHANNEL, &args).await?,
    ))
}
