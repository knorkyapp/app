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
    /// The type new tasks of the project get when none is asked for.
    #[serde(skip)]
    pub default_task_type: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct TaskRow {
    pub id: String,
    /// The number people use for it within its project (#12); none until
    /// the server has numbered it.
    pub number: Option<i64>,
    pub title: String,
    pub project_id: String,
    pub project: String,
    pub client: Option<String>,
    pub done: bool,
    /// "timed" or "todo" (a newer app may write others).
    pub task_type: String,
    /// The day it is due, YYYY-MM-DD; none without a date.
    pub due_date: Option<String>,
    pub parent_id: Option<String>,
    pub running: bool,
    pub estimate_minutes: Option<i64>,
    /// The banked time of the task's finished entries; a running entry's
    /// credit is added by whoever knows `now`.
    #[serde(skip)]
    pub finished_ms: i64,
}

/// One issue a task is linked to (Linear or GitHub), as the app last read it.
#[derive(Debug, Clone, Serialize)]
pub struct LinkRow {
    #[serde(skip)]
    pub task_id: String,
    /// "linear" or "github".
    pub source: String,
    /// The tracker's own id: Linear's issue id, GitHub's `owner/repo#42`.
    pub external_id: String,
    /// What people call it: `LIN-123`, `repo#42`; unknown until the app
    /// has read it from the tracker.
    pub identifier: Option<String>,
    pub url: Option<String>,
    /// The state's category: backlog, todo, inProgress, done or canceled.
    pub status: Option<String>,
    /// The tracker's own name for the state.
    pub status_name: Option<String>,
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
    /// Only the task with this number (needs `project_id`).
    pub number: Option<i64>,
    /// `Some(true)` done only, `Some(false)` open only, `None` both.
    pub done: Option<bool>,
    /// A case-insensitive substring of the title, taken literally.
    pub search: Option<String>,
    /// An issue the task is linked to, as [`issue_matches`] reads it.
    pub issue: Option<String>,
    /// `Some("timed")` or `Some("todo")` only, `None` both.
    pub task_type: Option<String>,
    /// Only tasks due on or before this day (YYYY-MM-DD).
    pub due_by: Option<String>,
    /// One of `own`, `due`, `last_worked`, `created`, `title`.
    pub sort: String,
    pub limit: i64,
}

/// What an `issue` filter is compared with: the text as given, and, for a
/// GitHub key `owner/repo#42`, the `repo#42` the app shows as its identifier.
/// Compared case-insensitively against a link's identifier, external id and
/// URL, so `LIN-123`, `lin-123`, `owner/repo#42`, `repo#42` and a pasted URL
/// all find their task.
pub fn issue_matches(issue: &str) -> Vec<String> {
    let issue = issue.trim().to_lowercase();
    let mut out = vec![issue.clone()];
    if let Some((owner_repo, number)) = issue.rsplit_once('#') {
        if let Some((_, repo)) = owner_repo.split_once('/') {
            out.push(format!("{repo}#{number}"));
        }
    }
    out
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
        r#"SELECT p.id, p.name, p.client_id, c.name AS "client?", p.archived, p.default_task_type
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
            default_task_type: r.default_task_type,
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
        r#"SELECT p.id, p.name, p.client_id, c.name AS "client?", p.archived, p.default_task_type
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
        default_task_type: r.default_task_type,
    }))
}

pub async fn tasks<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    filter: &TaskFilter,
) -> Result<Vec<TaskRow>, sqlx::Error> {
    let search = filter.search.as_deref().map(like_literal);
    let issue = filter.issue.as_deref().map(issue_matches);
    let done = filter.done.map(i64::from);
    let rows = sqlx::query!(
        r#"SELECT t.id, t.number, t.title, t.project_id, p.name AS "project!", c.name AS "client?",
                  t.done, t.task_type, t.due_date, t.parent_id, t.estimate_minutes,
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
             AND ($7::text IS NULL OR t.task_type = $7)
             AND ($8::text IS NULL OR t.due_date <= $8)
             AND ($10::bigint IS NULL OR t.number = $10)
             AND ($6::text[] IS NULL OR EXISTS (
                   SELECT 1 FROM task_links l WHERE l.user_id = $1 AND l.task_id = t.id
                     AND (lower(l.identifier) = ANY($6) OR lower(l.external_id) = ANY($6)
                          OR lower(l.url) = ANY($6))))
           ORDER BY
             CASE WHEN $9 = 'due' THEN t.due_date END ASC NULLS LAST,
             CASE WHEN $9 = 'last_worked' THEN
               (SELECT max(e.start_time) FROM time_entries e
                WHERE e.user_id = $1 AND e.task_id = t.id AND e.deleted_at IS NULL)
             END DESC NULLS LAST,
             CASE WHEN $9 = 'created' THEN t.created_at END DESC,
             CASE WHEN $9 = 'title' THEN lower(t.title) END ASC,
             t.sort_order, t.created_at, t.id
           LIMIT $5"#,
        user_id,
        filter.project_id.as_deref(),
        done,
        search.as_deref(),
        filter.limit,
        issue.as_deref(),
        filter.task_type.as_deref(),
        filter.due_by.as_deref(),
        filter.sort.as_str(),
        filter.number,
    )
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| TaskRow {
            id: r.id,
            number: r.number,
            title: r.title,
            project_id: r.project_id,
            project: r.project,
            client: r.client,
            done: r.done != 0,
            task_type: r.task_type,
            due_date: r.due_date,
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
        r#"SELECT t.id, t.number, t.title, t.project_id, p.name AS "project!", c.name AS "client?",
                  t.done, t.task_type, t.due_date, t.parent_id, t.estimate_minutes,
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
        number: r.number,
        title: r.title,
        project_id: r.project_id,
        project: r.project,
        client: r.client,
        done: r.done != 0,
        task_type: r.task_type,
        due_date: r.due_date,
        parent_id: r.parent_id,
        running: r.running,
        estimate_minutes: r.estimate_minutes,
        finished_ms: r.finished_ms,
    }))
}

/// One tag on a task, as the task lists show it.
#[derive(Debug, Clone, Serialize)]
pub struct TaskTagRow {
    #[serde(skip)]
    pub task_id: String,
    pub id: String,
    pub name: String,
}

/// The live tags on `task_ids`, each task's by name.
pub async fn task_tags<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    task_ids: &[String],
) -> Result<Vec<TaskTagRow>, sqlx::Error> {
    sqlx::query_as!(
        TaskTagRow,
        r#"SELECT tt.task_id, g.id, g.name
           FROM task_tags tt
           JOIN tags g ON g.id = tt.tag_id AND g.user_id = $1 AND g.deleted_at IS NULL
           WHERE tt.user_id = $1 AND tt.task_id = ANY($2)
           ORDER BY lower(g.name), g.id"#,
        user_id,
        task_ids,
    )
    .fetch_all(db)
    .await
}

/// The notes of a live task of the caller; none when there is no such task.
pub async fn task_notes<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    id: &str,
) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar!(
        "SELECT notes FROM tasks WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL",
        user_id,
        id,
    )
    .fetch_optional(db)
    .await
}

/// The issue links of `task_ids`, each task's in the order they were made.
pub async fn links<'e>(
    db: impl PgExecutor<'e>,
    user_id: &str,
    task_ids: &[String],
) -> Result<Vec<LinkRow>, sqlx::Error> {
    sqlx::query_as!(
        LinkRow,
        "SELECT task_id, source, external_id, identifier, url, status, status_name
         FROM task_links
         WHERE user_id = $1 AND task_id = ANY($2)
         ORDER BY task_id, linked_at, id",
        user_id,
        task_ids,
    )
    .fetch_all(db)
    .await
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
    use super::{issue_matches, like_literal};

    #[test]
    fn an_issue_is_matched_as_given_and_a_github_key_also_as_its_identifier() {
        assert_eq!(issue_matches(" LIN-123 "), vec!["lin-123"]);
        assert_eq!(
            issue_matches("Acme/Site#42"),
            vec!["acme/site#42", "site#42"]
        );
        assert_eq!(issue_matches("site#42"), vec!["site#42"]);
    }

    #[test]
    fn like_wildcards_and_the_escape_match_themselves() {
        assert_eq!(like_literal(r"50%_a\b"), r"50\%\_a\\b");
        assert_eq!(like_literal("plain"), "plain");
    }
}
