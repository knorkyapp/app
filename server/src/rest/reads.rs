//! The REST reads: each takes its arguments as query parameters and answers
//! what the MCP tool of the same name answers.

use axum::extract::{Path, State};
use axum::{Extension, Json};
use serde_json::Value;

use super::auth::RestUser;
use super::error::RestError;
use super::extract::Query;
use crate::ops::args::{
    DayLogArgs, EarningsArgs, GetNote, GetTask, GoalProgressArgs, ListClients, ListNotes,
    ListProjects, ListTags, ListTasks, TotalsArgs,
};
use crate::ops::{catalog, clock, daylog, earnings, goals, lists, notes, tags, timers, totals};
use crate::AppState;

type Answer = Result<Json<Value>, RestError>;

/// `list_clients`.
pub async fn clients(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<ListClients>,
) -> Answer {
    Ok(Json(lists::clients(&state.pool, &user, args).await?))
}

/// `list_projects`.
pub async fn projects(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<ListProjects>,
) -> Answer {
    Ok(Json(lists::projects(&state.pool, &user, args).await?))
}

/// `list_tasks`.
pub async fn tasks(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<ListTasks>,
) -> Answer {
    Ok(Json(lists::tasks(&state.pool, &user, args).await?))
}

/// `list_workspaces`.
pub async fn workspaces(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
) -> Answer {
    Ok(Json(catalog::workspaces(&state.pool, &user).await?))
}

/// `list_tags`.
pub async fn tag_list(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<ListTags>,
) -> Answer {
    Ok(Json(tags::list(&state.pool, &user, args).await?))
}

/// `get_task`; it takes no query parameters.
pub async fn task(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(task_id): Path<String>,
) -> Answer {
    Ok(Json(
        lists::task(&state.pool, &user, GetTask { task_id }).await?,
    ))
}

/// `get_running_timers`.
pub async fn timers(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
) -> Answer {
    Ok(Json(
        timers::running(&state.pool, &user, clock::now()).await?,
    ))
}

/// `get_time_totals`.
pub async fn totals(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<TotalsArgs>,
) -> Answer {
    Ok(Json(
        totals::totals(&state.pool, &user, &args, clock::now()).await?,
    ))
}

/// `get_goal_progress`.
pub async fn goals(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<GoalProgressArgs>,
) -> Answer {
    Ok(Json(
        goals::progress(&state.pool, &user, &args, clock::now()).await?,
    ))
}

/// `get_earnings`.
pub async fn earnings(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<EarningsArgs>,
) -> Answer {
    Ok(Json(
        earnings::earnings(&state.pool, &user, &args, clock::now()).await?,
    ))
}

/// `get_day_log`.
pub async fn day_log(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<DayLogArgs>,
) -> Answer {
    Ok(Json(
        daylog::log(&state.pool, &user, &args, clock::now()).await?,
    ))
}

/// `list_notes`.
pub async fn notes(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Query(args): Query<ListNotes>,
) -> Answer {
    Ok(Json(notes::list(&state.pool, &user, args).await?))
}

/// `get_note`: the note's id comes from the path.
pub async fn note(
    State(state): State<AppState>,
    Extension(RestUser(user)): Extension<RestUser>,
    Path(note_id): Path<String>,
) -> Answer {
    Ok(Json(
        notes::get(&state.pool, &user, GetNote { note_id }).await?,
    ))
}
