//! The task writes: create, rename, done/open, delete. Each tool call is one
//! transaction; an error drops it, so nothing of a refused call is kept.

use chrono::Utc;
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool};

use super::channel::Channel;
use super::clock::{hm, iso, new_id};
use super::error::OpError;
use super::writes::Writer;
use super::{clock, reads, timers};
use crate::capabilities::Capabilities;
use crate::schema::Columns;
use crate::task_types;

/// The longest title a tool accepts, in characters.
const TITLE_MAX_CHARS: usize = 500;

/// The longest notes a task accepts, in characters.
const NOTES_MAX_CHARS: usize = 10_000;

/// `notes` as given (none is empty), or refused when too long.
fn valid_notes(notes: Option<&str>) -> Result<String, OpError> {
    let notes = notes.unwrap_or("");
    if notes.chars().count() > NOTES_MAX_CHARS {
        return Err(OpError::Refused(format!(
            "The notes must be at most {NOTES_MAX_CHARS} characters."
        )));
    }
    Ok(notes.to_string())
}

/// `day` as a due date: a real calendar day written YYYY-MM-DD, or refused.
pub fn valid_due_date(day: &str) -> Result<String, OpError> {
    let day = day.trim();
    let real = day.len() == 10 && chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").is_ok();
    if !real {
        return Err(OpError::Refused(
            "A due date must be a real day written YYYY-MM-DD, e.g. 2026-11-14.".to_string(),
        ));
    }
    Ok(day.to_string())
}

/// `title` trimmed, or refused when that leaves nothing or too much.
fn valid_title(title: &str) -> Result<String, OpError> {
    let title = title.trim();
    let chars = title.chars().count();
    if chars == 0 || chars > TITLE_MAX_CHARS {
        return Err(OpError::Refused(format!(
            "The title must be 1–{TITLE_MAX_CHARS} characters."
        )));
    }
    Ok(title.to_string())
}

/// The issue a new task is for, as `create_task` takes it.
#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct NewLink {
    /// "linear" or "github".
    pub source: String,
    /// The tracker's own id: for Linear the issue's id (a UUID, not
    /// LIN-123); for GitHub `owner/repo#42`.
    pub external_id: String,
    /// What people call it, e.g. LIN-123. Required for Linear; for GitHub
    /// default `repo#42`, as the app shows it.
    pub identifier: Option<String>,
    /// The issue's https:// address. Required for Linear; for GitHub
    /// default its github.com address.
    pub url: Option<String>,
}

/// A link as the app's `newTaskLinkSchema` accepts it: the identifier and
/// the URL together, the URL https. Status is left to the app's next sync
/// with the tracker, as for a link it made without looking the issue up.
#[derive(Debug, Clone, PartialEq)]
pub struct ValidLink {
    pub source: &'static str,
    pub external_id: String,
    pub identifier: String,
    pub url: String,
}

/// The longest identifier, external id or URL a link accepts.
const LINK_FIELD_MAX_CHARS: usize = 2_000;

/// A GitHub issue key `owner/repo#42`, as the app's `parseIssueKey` reads
/// it: `(owner/repo, number)`.
fn github_key(key: &str) -> Option<(&str, &str)> {
    let (repo, number) = key.split_once('#')?;
    let (owner, name) = repo.split_once('/')?;
    let part = |s: &str| {
        !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    };
    let digits = !number.is_empty() && number.chars().all(|c| c.is_ascii_digit());
    (part(owner) && part(name) && digits).then_some((repo, number))
}

pub fn valid_link(link: &NewLink) -> Result<ValidLink, OpError> {
    let refused = |s: &str| Err(OpError::Refused(s.to_string()));
    let trimmed = |v: &Option<String>| {
        v.as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
    };
    let external_id = link.external_id.trim().to_string();
    let (identifier, url) = (trimmed(&link.identifier), trimmed(&link.url));
    let too_long = [Some(&external_id), identifier.as_ref(), url.as_ref()]
        .into_iter()
        .flatten()
        .any(|v| v.chars().count() > LINK_FIELD_MAX_CHARS);
    if external_id.is_empty() || too_long {
        return refused(&format!(
            "The link's external_id is required, and each of its fields must be at most {LINK_FIELD_MAX_CHARS} characters."
        ));
    }
    let (source, identifier, url) = match link.source.as_str() {
        "github" => {
            let Some((repo, number)) = github_key(&external_id) else {
                return refused(
                    "A GitHub link's external_id must be owner/repo#number, e.g. acme/site#42.",
                );
            };
            let name = repo.split_once('/').map_or(repo, |(_, name)| name);
            (
                "github",
                identifier.unwrap_or_else(|| format!("{name}#{number}")),
                url.unwrap_or_else(|| format!("https://github.com/{repo}/issues/{number}")),
            )
        }
        "linear" => match (identifier, url) {
            (Some(identifier), Some(url)) => ("linear", identifier, url),
            _ => {
                return refused(
                    "A Linear link needs the issue's identifier (e.g. LIN-123) and url.",
                )
            }
        },
        _ => return refused("The link's source must be linear or github."),
    };
    if !url.starts_with("https://") || url.len() <= "https://".len() {
        return refused("The link's url must start with https://.");
    }
    Ok(ValidLink {
        source,
        external_id,
        identifier,
        url,
    })
}

/// A task on top of a live, unarchived project of `user`, written as the
/// app's `insertTask` writes it (`src/storage/sql/tasks.ts`), and with
/// `link` the issue link its `createTaskFromIssue` writes in the same
/// transaction.
#[allow(clippy::too_many_arguments)]
pub async fn create(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    project_id: &str,
    title: &str,
    notes: Option<&str>,
    link: Option<&NewLink>,
    task_type: Option<&str>,
    due_date: Option<&str>,
) -> Result<Value, OpError> {
    let title = valid_title(title)?;
    let notes = valid_notes(notes)?;
    let due_date = due_date.map(valid_due_date).transpose()?;
    if let Some(kind) = task_type {
        if !task_types::KNOWN.contains(&kind) {
            return Err(OpError::Refused(format!(
                "task_type must be one of: {}.",
                task_types::KNOWN.join(", ")
            )));
        }
    }
    let link = link.map(valid_link).transpose()?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let project = reads::project(&mut *tx, user, project_id)
        .await?
        .ok_or(OpError::NotFound("project"))?;
    if project.archived {
        return Err(OpError::Refused(
            "That project is archived; unarchive it in the app first.".to_string(),
        ));
    }
    let task_type = task_type.unwrap_or(&project.default_task_type).to_string();
    // On top: below every task of the project, deleted ones included, as
    // the app counts them.
    let sort_order = sqlx::query_scalar!(
        r#"SELECT COALESCE(MIN(sort_order), 1) - 1 AS "sort_order!"
           FROM tasks WHERE user_id = $1 AND project_id = $2"#,
        user,
        project_id,
    )
    .fetch_one(&mut *tx)
    .await?;
    // The project's rate, else its client's, frozen into the task.
    let rate = sqlx::query_scalar!(
        r#"SELECT COALESCE(p.hourly_rate_cents, c.hourly_rate_cents) AS rate
           FROM projects p
           LEFT JOIN clients c ON c.id = p.client_id AND c.user_id = $1
           WHERE p.user_id = $1 AND p.id = $2"#,
        user,
        project_id,
    )
    .fetch_one(&mut *tx)
    .await?;
    let id = new_id();
    let now = iso(Utc::now());
    writer
        .put(
            &mut tx,
            "tasks",
            &id,
            json!({
                "project_id": project_id,
                "title": title,
                "estimate_minutes": null,
                "billable": 1,
                "done": 0,
                "task_type": task_type,
                "due_date": due_date,
                "notes": notes,
                "sort_order": sort_order,
                "hourly_rate_cents": rate,
                "created_at": now,
                "updated_at": now,
                "deleted_at": null,
            }),
        )
        .await?;
    let mut warning = None;
    if let Some(link) = &link {
        // An issue may be linked to several tasks: say which others hold it.
        let others = sqlx::query_scalar!(
            "SELECT t.title FROM task_links l
             JOIN tasks t ON t.id = l.task_id AND t.user_id = $1
             WHERE l.user_id = $1 AND l.source = $2 AND l.external_id = $3
               AND t.deleted_at IS NULL AND t.id <> $4
             ORDER BY l.linked_at, l.id",
            user,
            link.source,
            link.external_id,
            id,
        )
        .fetch_all(&mut *tx)
        .await?;
        warning = also_linked_warning(&link.identifier, &others);
        writer
            .put(
                &mut tx,
                "task_links",
                &format!("{id}:{}:{}", link.source, link.external_id),
                json!({
                    "task_id": id,
                    "source": link.source,
                    "external_id": link.external_id,
                    "identifier": link.identifier,
                    "url": link.url,
                    "linked_at": now,
                    "status": null,
                    "status_name": null,
                }),
            )
            .await?;
    }
    // The server numbers the task as it is stored: read the number back.
    let number = sqlx::query_scalar!(
        "SELECT number FROM tasks WHERE user_id = $1 AND id = $2",
        user,
        id,
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    let mut task = json!({
        "id": id,
        "number": number,
        "title": title,
        "project_id": project.id,
        "project": project.name,
        "done": false,
        "due_date": due_date,
    });
    if let Some(link) = link {
        task["link"] = json!({
            "source": link.source,
            "external_id": link.external_id,
            "identifier": link.identifier,
            "url": link.url,
        });
    }
    let mut answer = json!({ "task": task });
    if let Some(warning) = warning {
        answer["warning"] = json!(warning);
    }
    Ok(answer)
}

/// The warning for a new task's issue that `others` (their titles, oldest
/// link first) are linked to as well; none when no other task is.
fn also_linked_warning(identifier: &str, others: &[String]) -> Option<String> {
    let quoted: Vec<String> = others.iter().map(|t| format!("\"{t}\"")).collect();
    match quoted.as_slice() {
        [] => None,
        [one] => Some(format!("{identifier} is also linked to the task {one}.")),
        _ => Some(format!(
            "{identifier} is also linked to the tasks {}.",
            quoted.join(", ")
        )),
    }
}

/// A new title for a live task of `user`.
pub async fn rename(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    task_id: &str,
    title: &str,
) -> Result<Value, OpError> {
    let title = valid_title(title)?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let task = reads::task(&mut *tx, user, task_id)
        .await?
        .ok_or(OpError::NotFound("task"))?;
    let now = iso(Utc::now());
    writer
        .patch(
            &mut tx,
            "tasks",
            &task.id,
            json!({"title": title, "updated_at": now}),
        )
        .await?;
    tx.commit().await?;
    Ok(
        json!({"task": {"id": task.id, "title": title, "done": task.done, "due_date": task.due_date}}),
    )
}

/// Replaces the notes of a live task of `user`; "" clears them.
pub async fn set_notes(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    task_id: &str,
    notes: &str,
) -> Result<Value, OpError> {
    let notes = valid_notes(Some(notes))?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let task = reads::task(&mut *tx, user, task_id)
        .await?
        .ok_or(OpError::NotFound("task"))?;
    let now = iso(Utc::now());
    writer
        .patch(
            &mut tx,
            "tasks",
            &task.id,
            json!({"notes": notes, "updated_at": now}),
        )
        .await?;
    tx.commit().await?;
    Ok(json!({"task": {
        "id": task.id, "title": task.title, "done": task.done,
        "due_date": task.due_date, "notes": notes,
    }}))
}

/// Sets or, with `None`, clears the due date of a live task of `user`.
pub async fn set_due_date(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    task_id: &str,
    due_date: Option<&str>,
) -> Result<Value, OpError> {
    let due_date = due_date.map(valid_due_date).transpose()?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let task = reads::task(&mut *tx, user, task_id)
        .await?
        .ok_or(OpError::NotFound("task"))?;
    let now = iso(Utc::now());
    writer
        .patch(
            &mut tx,
            "tasks",
            &task.id,
            json!({"due_date": due_date, "updated_at": now}),
        )
        .await?;
    tx.commit().await?;
    Ok(
        json!({"task": {"id": task.id, "title": task.title, "done": task.done, "due_date": due_date}}),
    )
}

/// Marks a task of `user` done or open again. Done stops its running
/// entries first, on any device, as the app's `toggleDone` does.
pub async fn set_done(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    task_id: &str,
    done: bool,
) -> Result<Value, OpError> {
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let running = timers::lock_running(&mut tx, user).await?;
    let now = clock::now();
    let task = reads::task(&mut *tx, user, task_id)
        .await?
        .ok_or(OpError::NotFound("task"))?;
    timers::bank_own(&mut tx, &mut writer, &running, now).await?;
    let stopped = if done {
        timers::stop_task_in(&mut tx, &mut writer, &task.id, &running, now, None).await?
    } else {
        Vec::new()
    };
    set_done_flag(&mut tx, &mut writer, &task.id, done, &iso(now)).await?;
    tx.commit().await?;
    Ok(json!({
        "task": {"id": task.id, "title": task.title, "done": done, "due_date": task.due_date},
        "stopped": timers::stopped_json(&stopped),
    }))
}

/// Deletes a task of `user` for good, in every app, as the app's delete
/// does: its tags, issue links and field values go with it, and its
/// subtasks move up to where it was. A task that holds tracked time or a
/// running timer is refused: an AI or a script should not take the user's
/// time with it by accident. Its entries are deleted first, or the task in
/// the app.
pub async fn delete(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    task_id: &str,
) -> Result<Value, OpError> {
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    // no timer starts on it while it goes
    timers::lock_running(&mut tx, user).await?;
    let task = reads::task(&mut *tx, user, task_id)
        .await?
        .ok_or(OpError::NotFound("task"))?;
    if let Some(reason) = delete_refusal(task.running, task.finished_ms) {
        return Err(OpError::Refused(reason));
    }
    writer.delete(&mut tx, "tasks", &task.id).await?;
    tx.commit().await?;
    Ok(json!({"deleted": {
        "id": task.id,
        "title": task.title,
        "project_id": task.project_id,
        "project": task.project,
        "task_type": task.task_type,
    }}))
}

/// Why a task with a running timer or `finished_ms` of tracked time is not
/// deleted; none when it holds no time.
fn delete_refusal(running: bool, finished_ms: i64) -> Option<String> {
    if running {
        return Some("A timer is running on that task; stop it first.".to_string());
    }
    (finished_ms > 0).then(|| {
        format!(
            "That task holds {} of tracked time. Delete its entries first (delete_time_entry), or delete the task in the app; to keep the time, mark it done instead.",
            hm(finished_ms)
        )
    })
}

/// The bare PATCH marking a task done or open again. The caller has
/// already confirmed the task is the user's, and owns the transaction.
pub async fn set_done_flag(
    conn: &mut PgConnection,
    writer: &mut Writer<'_>,
    task_id: &str,
    done: bool,
    now: &str,
) -> Result<(), OpError> {
    writer
        .patch(
            conn,
            "tasks",
            task_id,
            json!({"done": i64::from(done), "updated_at": now}),
        )
        .await
}

#[cfg(test)]
mod tests {
    use super::{
        also_linked_warning, delete_refusal, valid_due_date, valid_link, valid_title, NewLink,
    };

    #[test]
    fn a_due_date_is_a_real_day_written_yyyy_mm_dd() {
        assert_eq!(valid_due_date(" 2026-11-14 ").unwrap(), "2026-11-14");
        assert_eq!(valid_due_date("2028-02-29").unwrap(), "2028-02-29");
        for bad in [
            "2026-02-30",
            "2026-1-14",
            "14.11.2026",
            "2026-11-14T10:00",
            "",
            "+2026-11-14",
        ] {
            assert!(valid_due_date(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_a_task_without_time_or_a_running_timer_may_be_deleted() {
        assert_eq!(delete_refusal(false, 0), None);
        assert!(delete_refusal(true, 0).unwrap().contains("running"));
        assert!(delete_refusal(false, 65 * 60_000).unwrap().contains("1:05"));
    }

    #[test]
    fn the_warning_names_every_other_task_holding_the_issue() {
        assert_eq!(also_linked_warning("LIN-1", &[]), None);
        assert_eq!(
            also_linked_warning("LIN-1", &["A".to_string()]).as_deref(),
            Some("LIN-1 is also linked to the task \"A\".")
        );
        assert_eq!(
            also_linked_warning("LIN-1", &["A".to_string(), "B".to_string()]).as_deref(),
            Some("LIN-1 is also linked to the tasks \"A\", \"B\".")
        );
    }

    fn link(
        source: &str,
        external_id: &str,
        identifier: Option<&str>,
        url: Option<&str>,
    ) -> NewLink {
        NewLink {
            source: source.to_string(),
            external_id: external_id.to_string(),
            identifier: identifier.map(str::to_string),
            url: url.map(str::to_string),
        }
    }

    #[test]
    fn a_github_link_fills_in_what_the_app_shows() {
        let l = valid_link(&link("github", " acme/site#42 ", None, None)).unwrap();
        assert_eq!(l.external_id, "acme/site#42");
        assert_eq!(l.identifier, "site#42");
        assert_eq!(l.url, "https://github.com/acme/site/issues/42");
        assert!(valid_link(&link("github", "site#42", None, None)).is_err());
        assert!(valid_link(&link("github", "acme/site#x", None, None)).is_err());
    }

    #[test]
    fn a_linear_link_needs_its_identifier_and_an_https_url() {
        let ok = link(
            "linear",
            "uuid",
            Some("LIN-1"),
            Some("https://linear.app/x/issue/LIN-1"),
        );
        assert_eq!(valid_link(&ok).unwrap().identifier, "LIN-1");
        assert!(valid_link(&link("linear", "uuid", Some("LIN-1"), None)).is_err());
        let plain = link("linear", "uuid", Some("LIN-1"), Some("http://linear.app/x"));
        assert!(valid_link(&plain).is_err());
        assert!(valid_link(&link("jira", "X-1", Some("X-1"), Some("https://x"))).is_err());
        assert!(valid_link(&link("linear", " ", Some("LIN-1"), Some("https://x"))).is_err());
    }

    #[test]
    fn a_title_is_trimmed_and_holds_1_to_500_characters() {
        assert_eq!(valid_title("  Hi  ").unwrap(), "Hi");
        assert!(valid_title("   ").is_err());
        assert!(valid_title(&"x".repeat(501)).is_err());
        // characters, not bytes
        assert_eq!(valid_title(&"ü".repeat(500)).unwrap().chars().count(), 500);
    }
}
