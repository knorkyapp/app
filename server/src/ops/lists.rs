//! The list reads: clients, projects and tasks.

use std::collections::HashMap;

use serde_json::{json, Value};
use sqlx::PgPool;

use super::args::{GetTask, ListClients, ListProjects, ListTasks};
use super::clock::{self, hm, minutes};
use super::error::OpError;
use super::reads::{self, TaskFilter};
use super::tasks;
use crate::task_types;

/// The most tasks `list_tasks` returns, and how many when not told.
const TASK_LIMIT_MAX: i64 = 200;
const TASK_LIMIT_DEFAULT: i64 = 50;
/// The orders `list_tasks` knows; the first is the default.
const TASK_SORTS: [&str; 5] = ["own", "due", "last_worked", "created", "title"];

/// `list_tasks`'s filter from its arguments, refusing invalid values
/// before any query.
fn task_filter(args: ListTasks) -> Result<TaskFilter, OpError> {
    // A number names one task: find it whether it is open or done, unless
    // the caller asks for a status.
    let default_status = if args.number.is_some() { "all" } else { "open" };
    let done = match args.status.as_deref().unwrap_or(default_status) {
        "open" => Some(false),
        "done" => Some(true),
        "all" => None,
        _ => {
            return Err(OpError::Refused(
                "status must be open, done or all.".to_string(),
            ))
        }
    };
    if let Some(kind) = args.task_type.as_deref() {
        if !task_types::KNOWN.contains(&kind) {
            return Err(OpError::Refused(
                "task_type must be timed or todo.".to_string(),
            ));
        }
    }
    if args.number.is_some() && args.project_id.is_none() {
        return Err(OpError::Refused(
            "number needs project_id: task numbers are per project.".to_string(),
        ));
    }
    let due_by = args
        .due_by
        .as_deref()
        .map(tasks::valid_due_date)
        .transpose()?;
    let sort = args.sort.unwrap_or_else(|| TASK_SORTS[0].to_string());
    if !TASK_SORTS.contains(&sort.as_str()) {
        return Err(OpError::Refused(
            "sort must be own, due, last_worked, created or title.".to_string(),
        ));
    }
    let limit = args.limit.unwrap_or(TASK_LIMIT_DEFAULT);
    if !(1..=TASK_LIMIT_MAX).contains(&limit) {
        return Err(OpError::Refused(format!(
            "limit must be within 1–{TASK_LIMIT_MAX}."
        )));
    }
    Ok(TaskFilter {
        project_id: args.project_id,
        number: args.number,
        done,
        search: args.search,
        issue: args.issue.filter(|i| !i.trim().is_empty()),
        task_type: args.task_type,
        due_by,
        sort,
        limit,
    })
}
pub async fn clients(pool: &PgPool, user: &str, args: ListClients) -> Result<Value, OpError> {
    let include_archived = args.include_archived.unwrap_or(false);
    let rows = reads::clients(pool, user, include_archived).await?;
    Ok(json!(rows))
}

/// The user's projects, ordered by name.
pub async fn projects(pool: &PgPool, user: &str, args: ListProjects) -> Result<Value, OpError> {
    let include_archived = args.include_archived.unwrap_or(false);
    let client_id = args.client_id.as_deref();
    let rows = reads::projects(pool, user, client_id, include_archived).await?;
    Ok(json!(rows))
}

/// The user's tasks with their running state, tracked time and links.
pub async fn tasks(pool: &PgPool, user: &str, args: ListTasks) -> Result<Value, OpError> {
    let filter = task_filter(args)?;
    let rows = reads::tasks(pool, user, &filter).await?;
    let running = reads::running_credit(pool, user, clock::now()).await?;
    let ids: Vec<String> = rows.iter().map(|r| r.id.clone()).collect();
    let mut links: HashMap<String, Vec<reads::LinkRow>> = HashMap::new();
    for link in reads::links(pool, user, &ids).await? {
        links.entry(link.task_id.clone()).or_default().push(link);
    }
    let mut tags: HashMap<String, Vec<reads::TaskTagRow>> = HashMap::new();
    for tag in reads::task_tags(pool, user, &ids).await? {
        tags.entry(tag.task_id.clone()).or_default().push(tag);
    }
    let rows: Vec<Value> = rows
        .into_iter()
        .map(|row| {
            let own_links = links.remove(&row.id).unwrap_or_default();
            let own_tags = tags.remove(&row.id).unwrap_or_default();
            task_json(row, &running, own_links, own_tags)
        })
        .collect();
    Ok(json!(rows))
}

/// One task as `list_tasks` lists it, with its tracked time, links and tags.
fn task_json(
    row: reads::TaskRow,
    running: &HashMap<String, i64>,
    links: Vec<reads::LinkRow>,
    tags: Vec<reads::TaskTagRow>,
) -> Value {
    let ms = row.finished_ms + running.get(&row.id).copied().unwrap_or(0);
    let mut out = json!(row);
    out["tracked_minutes"] = json!(minutes(ms));
    // to the second: a client that counts on between reads stays exact
    out["tracked_seconds"] = json!(ms / 1000);
    out["tracked_hm"] = json!(hm(ms));
    out["links"] = json!(links);
    out["tags"] = json!(tags);
    out
}

/// One task as `list_tasks` lists it, and its notes.
pub async fn task(pool: &PgPool, user: &str, args: GetTask) -> Result<Value, OpError> {
    let row = reads::task(pool, user, &args.task_id)
        .await?
        .ok_or(OpError::NotFound("task"))?;
    let notes = reads::task_notes(pool, user, &row.id)
        .await?
        .unwrap_or_default();
    let running = reads::running_credit(pool, user, clock::now()).await?;
    let ids = std::slice::from_ref(&row.id);
    let links = reads::links(pool, user, ids).await?;
    let tags = reads::task_tags(pool, user, ids).await?;
    let mut out = task_json(row, &running, links, tags);
    out["notes"] = json!(notes);
    Ok(json!({ "task": out }))
}
