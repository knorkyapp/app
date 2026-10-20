//! What the tools read: the caller's live rows only. A row whose parent is
//! deleted is hidden with it; every join repeats the `user_id` guard, so
//! isolation never rests on ids being unique across users.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Utc};

use serde::Serialize;
use sqlx::PgExecutor;

use super::clock::credited_ms;

#[derive(Debug, Clone, Serialize)]
pub struct ClientRow {
    pub id: String,
    pub name: String,
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProjectRow {
    pub id: String,
    pub name: String,
    pub client_id: Option<String>,
    pub client: Option<String>,
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct TaskRow {
    pub id: String,
    pub title: String,
    pub project_id: String,
    pub project: String,
    pub client: Option<String>,
    pub done: bool,
    pub parent_id: Option<String>,
    pub running: bool,
    pub estimate_minutes: Option<i64>,
    /// The banked time of the task's finished entries; a running entry's
    /// credit is added by whoever knows `now`.
    #[serde(skip)]
    pub finished_ms: i64,
}

/// One monthly work-time target, with its client.
#[derive(Debug, Clone)]
pub struct ClientGoalRow {
    pub client_id: String,
    pub client: String,
    pub goal_id: String,
    /// What the user named it; may be empty.
    pub label: String,
    pub minutes: i64,
}

/// Which tasks `tasks` returns.
#[derive(Debug, Clone, Default)]
pub struct TaskFilter {
    pub project_id: Option<String>,
    /// `Some(true)` done only, `Some(false)` open only, `None` both.
    pub done: Option<bool>,
    /// A case-insensitive substring of the title, taken literally.
    pub search: Option<String>,
    pub limit: i64,
}

/// `text` for `ILIKE … ESCAPE '\'`: its `\`, `%` and `_` match themselves.
pub fn like_literal(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

pub async fn clients<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    include_archived: bool,
) -> Result<Vec<ClientRow>, sqlx::Error> {
    let rows = sqlx::query!(
        "SELECT id, name, archived FROM clients
         WHERE user_id = $1 AND deleted_at IS NULL AND ($2 OR archived = 0)
         ORDER BY name, id",
        user_id,
        include_archived,
    )
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| ClientRow {
            id: r.id,
            name: r.name,
            archived: r.archived != 0,
        })
        .collect())
}

/// One live client of the caller, archived or not.
pub async fn client<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    id: &str,
) -> Result<Option<ClientRow>, sqlx::Error> {
    let row = sqlx::query!(
        "SELECT id, name, archived FROM clients
         WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL",
        user_id,
        id,
    )
    .fetch_optional(db)
    .await?;
    Ok(row.map(|r| ClientRow {
        id: r.id,
        name: r.name,
        archived: r.archived != 0,
    }))
}

/// The live goals of `client_id`, or else of every live non-archived
/// client, client by client (by name) and each client's ascending by
/// minutes, as the app shows them.
pub async fn goals_by_client<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    client_id: Option<&str>,
) -> Result<Vec<ClientGoalRow>, sqlx::Error> {
    sqlx::query_as!(
        ClientGoalRow,
        r#"SELECT g.client_id, c.name AS client, g.id AS goal_id, g.label, g.minutes
           FROM client_goals g
           JOIN clients c ON c.id = g.client_id AND c.user_id = $1 AND c.deleted_at IS NULL
           WHERE g.user_id = $1 AND g.deleted_at IS NULL
             AND ($2::text IS NULL OR g.client_id = $2)
             AND ($2::text IS NOT NULL OR c.archived = 0)
           ORDER BY c.name, c.id, g.minutes, g.id"#,
        user_id,
        client_id,
    )
    .fetch_all(db)
    .await
}

pub async fn projects<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    client_id: Option<&str>,
    include_archived: bool,
) -> Result<Vec<ProjectRow>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"SELECT p.id, p.name, p.client_id, c.name AS "client?", p.archived
           FROM projects p
           LEFT JOIN clients c ON c.id = p.client_id AND c.user_id = $1 AND c.deleted_at IS NULL
           WHERE p.user_id = $1 AND p.deleted_at IS NULL
             AND ($2::text IS NULL OR p.client_id = $2)
             AND ($3 OR p.archived = 0)
           ORDER BY p.name, p.id"#,
        user_id,
        client_id,
        include_archived,
    )
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| ProjectRow {
            id: r.id,
            name: r.name,
            client_id: r.client_id,
            client: r.client,
            archived: r.archived != 0,
        })
        .collect())
}

/// One live project of the caller, archived or not.
pub async fn project<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    id: &str,
) -> Result<Option<ProjectRow>, sqlx::Error> {
    let row = sqlx::query!(
        r#"SELECT p.id, p.name, p.client_id, c.name AS "client?", p.archived
           FROM projects p
           LEFT JOIN clients c ON c.id = p.client_id AND c.user_id = $1 AND c.deleted_at IS NULL
           WHERE p.user_id = $1 AND p.id = $2 AND p.deleted_at IS NULL"#,
        user_id,
        id,
    )
    .fetch_optional(db)
    .await?;
    Ok(row.map(|r| ProjectRow {
        id: r.id,
        name: r.name,
        client_id: r.client_id,
        client: r.client,
        archived: r.archived != 0,
    }))
}

pub async fn tasks<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    filter: &TaskFilter,
) -> Result<Vec<TaskRow>, sqlx::Error> {
    let search = filter.search.as_deref().map(like_literal);
    let done = filter.done.map(i64::from);
    let rows = sqlx::query!(
        r#"SELECT t.id, t.title, t.project_id, p.name AS "project!", c.name AS "client?",
                  t.done, t.parent_id, t.estimate_minutes,
                  EXISTS (SELECT 1 FROM time_entries e WHERE e.user_id = $1 AND e.task_id = t.id
                          AND e.end_time IS NULL AND e.deleted_at IS NULL) AS "running!",
                  (SELECT COALESCE(sum(e.duration_ms), 0)::bigint FROM time_entries e
                   WHERE e.user_id = $1 AND e.task_id = t.id
                     AND e.end_time IS NOT NULL AND e.deleted_at IS NULL) AS "finished_ms!"
           FROM tasks t
           JOIN projects p ON p.id = t.project_id AND p.user_id = $1 AND p.deleted_at IS NULL
           LEFT JOIN clients c ON c.id = p.client_id AND c.user_id = $1 AND c.deleted_at IS NULL
           WHERE t.user_id = $1 AND t.deleted_at IS NULL
             AND ($2::text IS NULL OR t.project_id = $2)
             AND ($3::bigint IS NULL OR t.done = $3)
             AND ($4::text IS NULL OR t.title ILIKE '%' || $4 || '%' ESCAPE '\')
           ORDER BY t.sort_order, t.created_at, t.id
           LIMIT $5"#,
        user_id,
        filter.project_id.as_deref(),
        done,
        search.as_deref(),
        filter.limit,
    )
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| TaskRow {
            id: r.id,
            title: r.title,
            project_id: r.project_id,
            project: r.project,
            client: r.client,
            done: r.done != 0,
            parent_id: r.parent_id,
            running: r.running,
            estimate_minutes: r.estimate_minutes,
            finished_ms: r.finished_ms,
        })
        .collect())
}

/// One live task of the caller in a live project.
pub async fn task<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    id: &str,
) -> Result<Option<TaskRow>, sqlx::Error> {
    let row = sqlx::query!(
        r#"SELECT t.id, t.title, t.project_id, p.name AS "project!", c.name AS "client?",
                  t.done, t.parent_id, t.estimate_minutes,
                  EXISTS (SELECT 1 FROM time_entries e WHERE e.user_id = $1 AND e.task_id = t.id
                          AND e.end_time IS NULL AND e.deleted_at IS NULL) AS "running!",
                  (SELECT COALESCE(sum(e.duration_ms), 0)::bigint FROM time_entries e
                   WHERE e.user_id = $1 AND e.task_id = t.id
                     AND e.end_time IS NOT NULL AND e.deleted_at IS NULL) AS "finished_ms!"
           FROM tasks t
           JOIN projects p ON p.id = t.project_id AND p.user_id = $1 AND p.deleted_at IS NULL
           LEFT JOIN clients c ON c.id = p.client_id AND c.user_id = $1 AND c.deleted_at IS NULL
           WHERE t.user_id = $1 AND t.id = $2 AND t.deleted_at IS NULL"#,
        user_id,
        id,
    )
    .fetch_optional(db)
    .await?;
    Ok(row.map(|r| TaskRow {
        id: r.id,
        title: r.title,
        project_id: r.project_id,
        project: r.project,
        client: r.client,
        done: r.done != 0,
        parent_id: r.parent_id,
        running: r.running,
        estimate_minutes: r.estimate_minutes,
        finished_ms: r.finished_ms,
    }))
}

/// The ids of the caller's tasks with a running entry.
pub async fn running_task_ids<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
) -> Result<HashSet<String>, sqlx::Error> {
    let ids = sqlx::query_scalar!(
        "SELECT DISTINCT task_id FROM time_entries
         WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL",
        user_id,
    )
    .fetch_all(db)
    .await?;
    Ok(ids.into_iter().collect())
}

/// Each running entry's credit so far as of `now`, summed per task.
pub async fn running_credit<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    now: DateTime<Utc>,
) -> Result<HashMap<String, i64>, sqlx::Error> {
    let rows = sqlx::query!(
        "SELECT task_id, start_time, duration_ms, heartbeat_at FROM time_entries
         WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL",
        user_id,
    )
    .fetch_all(db)
    .await?;
    let n = rows.len();
    let mut credit = HashMap::new();
    for r in rows {
        let ms = credited_ms(
            r.duration_ms,
            r.heartbeat_at.as_deref(),
            &r.start_time,
            now,
            n,
        );
        *credit.entry(r.task_id).or_default() += ms;
    }
    Ok(credit)
}

#[cfg(test)]
mod tests {
    use super::like_literal;

    #[test]
    fn like_wildcards_and_the_escape_match_themselves() {
        assert_eq!(like_literal(r"50%_a\b"), r"50\%\_a\\b");
        assert_eq!(like_literal("plain"), "plain");
    }
}
