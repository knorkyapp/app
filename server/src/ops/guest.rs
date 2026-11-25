//! What a guest's project link can read and do: the project's to-dos, one
//! to-do's details, a new to-do, a to-do's new title, and done or open again. Never a timed task,
//! never a delete. Every write is the owner's, made through `tasks` as the guest
//! link's pseudo-device ([`Channel::Guest`]), so the app's rules, the plan's
//! limits and sync all hold.

use chrono::Utc;
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::PgPool;

use super::channel::Channel;
use super::clock::iso;
use super::error::OpError;
use super::tasks;
use super::writes::Writer;
use crate::capabilities::Capabilities;
use crate::project_share_links::{guest_field, guest_names, Found};
use crate::schema::Columns;

/// The most to-dos the page lists, done ones last.
const LIST_MAX: i64 = 500;

/// The only kind of task a guest sees or adds.
const TODO: &str = "todo";

/// The project as the guest's page shows it.
#[derive(Debug, Serialize)]
pub struct GuestView {
    pub project: String,
    pub color: String,
    pub guest: String,
    /// Everyone the project's links are for, this guest too, oldest first:
    /// only their names.
    pub guests: Vec<String>,
    pub tasks: Vec<GuestTask>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct GuestTask {
    pub id: String,
    pub title: String,
    pub done: bool,
    /// A day (`YYYY-MM-DD`), or `None`: the card shows it as in the app.
    pub due_date: Option<String>,
    /// The shown to-do this one sits under, or `None` at the top level.
    pub parent_id: Option<String>,
}

/// One to-do as the guest's details window shows it: what the list has, and
/// its description and dates. Nothing else of the task: no time, rate,
/// tags, history, issue links or other task fields.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct GuestTaskDetails {
    pub id: String,
    pub title: String,
    pub done: bool,
    /// The description, as Markdown; empty when there is none.
    pub notes: String,
    /// A day (`YYYY-MM-DD`), or `None`.
    pub due_date: Option<String>,
    pub created_at: String,
    /// When it was ticked done, as the app shows it: a to-do holds no time,
    /// so its last change. `None` while it is open.
    pub completed_at: Option<String>,
}

/// The link's project's name and colour; `None` when it is deleted or
/// archived, and the link does not work.
pub async fn open_project(
    pool: &PgPool,
    link: &Found,
) -> Result<Option<(String, String)>, sqlx::Error> {
    let project = sqlx::query!(
        "SELECT name, color FROM projects
         WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL AND archived = 0",
        link.user_id,
        link.project_id,
    )
    .fetch_optional(pool)
    .await?;
    Ok(project.map(|p| (p.name, p.color)))
}

/// The link's project and its shown to-dos (top-level ones and those under them), in the project's order (the
/// cap keeps open ones first); `None` when
/// the project is deleted or archived.
pub async fn view(pool: &PgPool, link: &Found) -> Result<Option<GuestView>, sqlx::Error> {
    let Some((name, color)) = open_project(pool, link).await? else {
        return Ok(None);
    };
    // the shown to-dos: the top-level ones, and the to-dos under a shown one;
    // a to-do under a timed task, a deleted one or another project's stays
    // hidden with everything under it (`listed` holds the same rule)
    let rows = sqlx::query!(
        r#"WITH RECURSIVE shown AS (
             SELECT id, title, done, due_date, parent_id, sort_order, created_at FROM tasks
              WHERE user_id = $1 AND project_id = $2 AND deleted_at IS NULL
                AND task_type = $3 AND parent_id IS NULL
             UNION
             SELECT t.id, t.title, t.done, t.due_date, t.parent_id, t.sort_order, t.created_at
               FROM tasks t JOIN shown s ON t.parent_id = s.id
              WHERE t.user_id = $1 AND t.project_id = $2 AND t.deleted_at IS NULL
                AND t.task_type = $3
           ),
           -- the cap keeps the open ones first; the page gets them in the
           -- project's own order, so a done head stays in its place (treeRows)
           capped AS (
             SELECT * FROM shown ORDER BY done, sort_order, created_at, id LIMIT $4
           )
           SELECT id AS "id!", title AS "title!", done AS "done!", due_date, parent_id
             FROM capped
            ORDER BY sort_order, created_at, id"#,
        link.user_id,
        link.project_id,
        TODO,
        LIST_MAX,
    )
    .fetch_all(pool)
    .await?;
    let guests = guest_names(pool, &link.user_id, &link.project_id).await?;
    Ok(Some(GuestView {
        project: name,
        color,
        guest: link.guest_name.clone(),
        guests,
        tasks: rows
            .into_iter()
            .map(|r| GuestTask {
                id: r.id,
                title: r.title,
                done: r.done != 0,
                due_date: r.due_date,
                parent_id: r.parent_id,
            })
            .collect(),
    }))
}

/// One of the to-dos the guest's list shows ([`listed`]). Any other task is
/// "not found", the same as one that does not exist.
pub async fn details(
    pool: &PgPool,
    link: &Found,
    task_id: &str,
) -> Result<GuestTaskDetails, OpError> {
    listed(pool, link, task_id).await?;
    let row = sqlx::query!(
        "SELECT id, title, done, notes, due_date, created_at, updated_at FROM tasks
         WHERE user_id = $1 AND id = $2 AND project_id = $3 AND deleted_at IS NULL
           AND task_type = $4",
        link.user_id,
        task_id,
        link.project_id,
        TODO,
    )
    .fetch_optional(pool)
    .await?
    .ok_or(OpError::NotFound("task"))?;
    let done = row.done != 0;
    Ok(GuestTaskDetails {
        id: row.id,
        title: row.title,
        done,
        notes: row.notes,
        due_date: row.due_date,
        created_at: row.created_at,
        completed_at: done.then_some(row.updated_at),
    })
}

/// A new to-do on top of the link's project, with the guest's name in the
/// link's field while that field is still one of the project's.
pub async fn add(
    pool: &PgPool,
    (columns, default): (&Columns, &Capabilities),
    link: &Found,
    title: &str,
) -> Result<GuestTask, OpError> {
    let made = tasks::create(
        pool,
        columns,
        default,
        &link.user_id,
        Channel::Guest,
        &link.project_id,
        title,
        None,
        None,
        Some(TODO),
        None,
    )
    .await?;
    let task = &made["task"];
    let id = task["id"].as_str().unwrap_or_default().to_string();
    let title = task["title"].as_str().unwrap_or_default().to_string();
    if let Err(err) = sign(pool, (columns, default), link, &id).await {
        // the to-do is there; only the guest's name on it is missing
        tracing::warn!(error = %err.sentence(), "guest link: could not sign a to-do");
    }
    Ok(GuestTask {
        id,
        title,
        done: false,
        due_date: None,
        parent_id: None,
    })
}

/// Writes the guest's name into to-do `task_id`: into the link's field while
/// it is still one of the project's, else into the field a newer link made
/// after the owner deleted it; nowhere when the project has none.
async fn sign(
    pool: &PgPool,
    (columns, default): (&Columns, &Capabilities),
    link: &Found,
    task_id: &str,
) -> Result<(), OpError> {
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, &link.user_id, Channel::Guest, columns, default).await?;
    let own = sqlx::query_scalar!(
        "SELECT id FROM task_fields
         WHERE user_id = $1 AND id = $2 AND project_id = $3 AND deleted_at IS NULL",
        link.user_id,
        link.field_id,
        link.project_id,
    )
    .fetch_optional(&mut *tx)
    .await?;
    let field = match own {
        Some(id) => id,
        None => match guest_field(&mut tx, &link.user_id, &link.project_id).await? {
            Some(id) => id,
            None => return Ok(()),
        },
    };
    let now = iso(Utc::now());
    writer
        .put(
            &mut tx,
            "task_field_values",
            &format!("{task_id}:{field}"),
            json!({
                "task_id": task_id,
                "field_id": field,
                "value": Value::String(link.guest_name.clone()).to_string(),
                "created_at": now,
                "updated_at": now,
                "deleted_at": null,
            }),
        )
        .await?;
    tx.commit().await?;
    Ok(())
}

/// `Ok` when `task_id` is a to-do the guest's list shows: a live to-do of the
/// link's project with only such to-dos above it, as `view` lists them.
async fn listed(pool: &PgPool, link: &Found, task_id: &str) -> Result<(), OpError> {
    let shown = sqlx::query_scalar!(
        r#"WITH RECURSIVE shown AS (
             SELECT id FROM tasks
              WHERE user_id = $1 AND project_id = $2 AND deleted_at IS NULL
                AND task_type = $3 AND parent_id IS NULL
             UNION
             SELECT t.id FROM tasks t JOIN shown s ON t.parent_id = s.id
              WHERE t.user_id = $1 AND t.project_id = $2 AND t.deleted_at IS NULL
                AND t.task_type = $3
           )
           SELECT EXISTS (SELECT 1 FROM shown WHERE id = $4) AS "shown!""#,
        link.user_id,
        link.project_id,
        TODO,
        task_id,
    )
    .fetch_one(pool)
    .await?;
    if shown {
        Ok(())
    } else {
        Err(OpError::NotFound("task"))
    }
}

/// A new title for a to-do of the link's project.
pub async fn rename(
    pool: &PgPool,
    (columns, default): (&Columns, &Capabilities),
    link: &Found,
    task_id: &str,
    title: &str,
) -> Result<String, OpError> {
    listed(pool, link, task_id).await?;
    let renamed = tasks::rename(
        pool,
        columns,
        default,
        &link.user_id,
        Channel::Guest,
        task_id,
        title,
    )
    .await?;
    Ok(renamed["task"]["title"]
        .as_str()
        .unwrap_or_default()
        .to_string())
}

/// Marks a to-do of the link's project done or open again.
pub async fn set_done(
    pool: &PgPool,
    (columns, default): (&Columns, &Capabilities),
    link: &Found,
    task_id: &str,
    done: bool,
) -> Result<(), OpError> {
    listed(pool, link, task_id).await?;
    tasks::set_done(
        pool,
        columns,
        default,
        &link.user_id,
        Channel::Guest,
        task_id,
        done,
    )
    .await?;
    Ok(())
}
