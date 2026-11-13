//! The list reads: clients, projects and tasks.

use std::collections::HashMap;

use serde_json::{json, Value};
use sqlx::PgPool;

use super::args::{ListClients, ListProjects, ListTasks};
use super::clock::{self, hm, minutes};
use super::error::OpError;
use super::reads::{self, TaskFilter};
use super::tasks;
use crate::task_types;

/// The most tasks `list_tasks` returns, and how many when not told.
const TASK_LIMIT_MAX: i64 = 200;
const TASK_LIMIT_DEFAULT: i64 = 50;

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
    if let Some(kind) = args.task_type.as_deref() {
        if !task_types::KNOWN.contains(&kind) {
            return Err(OpError::Refused(
                "task_type must be timed or todo.".to_string(),
            ));
        }
    }
    let due_by = args
        .due_by
        .as_deref()
        .map(tasks::valid_due_date)
        .transpose()?;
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
        task_type: args.task_type,
        due_by,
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
    let rows: Vec<Value> = rows
        .into_iter()
        .map(|row| {
            let ms = row.finished_ms + running.get(&row.id).copied().unwrap_or(0);
            let mut out = json!(row);
            out["tracked_minutes"] = json!(minutes(ms));
            // to the second: a client that counts on between reads stays exact
            out["tracked_seconds"] = json!(ms / 1000);
            out["tracked_hm"] = json!(hm(ms));
            out["links"] = json!(links.remove(&row.id).unwrap_or_default());
            out
        })
        .collect();
    Ok(json!(rows))
}
