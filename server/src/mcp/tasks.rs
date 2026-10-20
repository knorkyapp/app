//! The task writes: create, rename, done/open. Each tool call is one
//! transaction; an error drops it, so nothing of a refused call is kept.

use chrono::Utc;
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool};

use super::answer::ToolError;
use super::clock::{iso, new_id};
use super::writes::Writer;
use super::{clock, reads, timers};
use crate::schema::Columns;

/// The longest title a tool accepts, in characters.
const TITLE_MAX_CHARS: usize = 500;

/// The longest notes a new task accepts, in characters.
const NOTES_MAX_CHARS: usize = 10_000;

/// `notes` as given (none is empty), or refused when too long.
fn valid_notes(notes: Option<&str>) -> Result<String, ToolError> {
    let notes = notes.unwrap_or("");
    if notes.chars().count() > NOTES_MAX_CHARS {
        return Err(ToolError::Refused(format!(
            "The notes must be at most {NOTES_MAX_CHARS} characters."
        )));
    }
    Ok(notes.to_string())
}

/// `title` trimmed, or refused when that leaves nothing or too much.
fn valid_title(title: &str) -> Result<String, ToolError> {
    let title = title.trim();
    let chars = title.chars().count();
    if chars == 0 || chars > TITLE_MAX_CHARS {
        return Err(ToolError::Refused(format!(
            "The title must be 1–{TITLE_MAX_CHARS} characters."
        )));
    }
    Ok(title.to_string())
}

/// A task on top of a live, unarchived project of `user`, written as the
/// app's `insertTask` writes it (`src/storage/sql/tasks.ts`).
pub async fn create(
    pool: &PgPool,
    columns: &Columns,
    user: &str,
    project_id: &str,
    title: &str,
    notes: Option<&str>,
) -> Result<Value, ToolError> {
    let title = valid_title(title)?;
    let notes = valid_notes(notes)?;
    let mut tx = pool.begin().await?;
    let project = reads::project(&mut *tx, user, project_id)
        .await?
        .ok_or(ToolError::NotFound("project"))?;
    if project.archived {
        return Err(ToolError::Refused(
            "That project is archived; unarchive it in the app first.".to_string(),
        ));
    }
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
    let mut writer = Writer::new(user, columns);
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
                "notes": notes,
                "sort_order": sort_order,
                "hourly_rate_cents": rate,
                "created_at": now,
                "updated_at": now,
                "deleted_at": null,
            }),
        )
        .await?;
    tx.commit().await?;
    Ok(json!({"task": {
        "id": id,
        "title": title,
        "project_id": project.id,
        "project": project.name,
    }}))
}

/// A new title for a live task of `user`.
pub async fn rename(
    pool: &PgPool,
    columns: &Columns,
    user: &str,
    task_id: &str,
    title: &str,
) -> Result<Value, ToolError> {
    let title = valid_title(title)?;
    let mut tx = pool.begin().await?;
    let task = reads::task(&mut *tx, user, task_id)
        .await?
        .ok_or(ToolError::NotFound("task"))?;
    let now = iso(Utc::now());
    let mut writer = Writer::new(user, columns);
    writer
        .patch(
            &mut tx,
            "tasks",
            &task.id,
            json!({"title": title, "updated_at": now}),
        )
        .await?;
    tx.commit().await?;
    Ok(json!({"task": {"id": task.id, "title": title}}))
}

/// Marks a task of `user` done or open again. Done stops its running
/// entries first, on any device, as the app's `toggleDone` does.
pub async fn set_done(
    pool: &PgPool,
    columns: &Columns,
    user: &str,
    task_id: &str,
    done: bool,
) -> Result<Value, ToolError> {
    let mut tx = pool.begin().await?;
    let running = timers::lock_running(&mut tx, user).await?;
    let now = clock::now();
    let task = reads::task(&mut *tx, user, task_id)
        .await?
        .ok_or(ToolError::NotFound("task"))?;
    let mut writer = Writer::new(user, columns);
    timers::bank_own(&mut tx, &mut writer, &running, now).await?;
    let stopped = if done {
        timers::stop_task_in(&mut tx, &mut writer, &task.id, &running, now, None).await?
    } else {
        Vec::new()
    };
    set_done_flag(&mut tx, &mut writer, &task.id, done, &iso(now)).await?;
    tx.commit().await?;
    Ok(json!({
        "task": {"id": task.id, "title": task.title, "done": done},
        "stopped": timers::stopped_json(&stopped),
    }))
}

/// The bare PATCH marking a task done or open again. The caller has
/// already confirmed the task is the user's, and owns the transaction.
pub async fn set_done_flag(
    conn: &mut PgConnection,
    writer: &mut Writer<'_>,
    task_id: &str,
    done: bool,
    now: &str,
) -> Result<(), ToolError> {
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
    use super::valid_title;

    #[test]
    fn a_title_is_trimmed_and_holds_1_to_500_characters() {
        assert_eq!(valid_title("  Hi  ").unwrap(), "Hi");
        assert!(valid_title("   ").is_err());
        assert!(valid_title(&"x".repeat(501)).is_err());
        // characters, not bytes
        assert_eq!(valid_title(&"ü".repeat(500)).unwrap().chars().count(), 500);
    }
}
