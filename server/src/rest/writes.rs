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
    AddEntryArgs, AgentWorkReport, CreateTask, DeleteEntryArgs, DeleteTask, EndBreak,
    SetWorkingDay, StartBreak, StartTimer, StopTimer, UpdateEntryArgs,
};
use crate::ops::channel::Channel;
use crate::ops::{agent_work, breaks, clock, entries, tasks, timers, workdays};
use crate::AppState;

type Answer = Result<Json<Value>, RestError>;

const CHANNEL: Channel = Channel::Api;

/// `PATCH /tasks/{task_id}`: a new title, done or open again, or both
/// (title first).
#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct TaskPatch {
    /// The new title, 1–500 characters.
    pub title: Option<String>,
    /// true marks the task done (stopping its timer), false open again.
    pub done: Option<bool>,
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
    )
    .await?;
    Ok(Json(answer))
}

/// `rename_task` and `set_task_done`.
pub async fn patch_task(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(task_id): Path<String>,
    Body(body): Body,
) -> Answer {
    let patch: TaskPatch = parse(body)?;
    if patch.title.is_none() && patch.done.is_none() {
        return Err(RestError::BadRequest(
            "give title, done or both".to_string(),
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
