//! `start_break` and `end_break`: time tracked as not working, as the app's
//! breaks store (`src/stores/breaks.ts`) tracks it. A break stops the work
//! timers, and work and a break never overlap: `start_timer` ends a running
//! break too.
//!
//! The app remembers on the device that started a break which tasks it
//! stopped, and brings them back when that device ends it. The assistant
//! needs no memory of its own for that: the entries its `start_break`
//! stopped end at the very instant the break starts, so ending a break the
//! assistant started resumes exactly the tasks whose entries ended then.

use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool};

use super::answer::ToolError;
use super::clock::{self, iso, new_id};
use super::timers::{self, valid_note, EndedBreak, RunningEntry};
use super::writes::Writer;
use super::ASSISTANT_DEVICE_ID;
use crate::capabilities::Capabilities;
use crate::schema::Columns;

/// Starts a break: banks the assistant's own entries, stops every running
/// timer (on every device, as the app's break does through its pause-all),
/// and opens a break owned by the assistant. A break already running is
/// joined, not doubled.
pub async fn start(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    note: Option<&str>,
) -> Result<Value, ToolError> {
    let note = valid_note(note)?;
    let mut tx = pool.begin().await?;
    let running = timers::lock_running(&mut tx, user).await?;
    let now = clock::now();
    let mut writer = Writer::new(user, columns, default);
    timers::bank_own(&mut tx, &mut writer, &running, now).await?;
    let mut stopped = Vec::new();
    for entry in &running {
        stopped
            .push(timers::stop_entry(&mut tx, &mut writer, entry, running.len(), now, None).await?);
    }
    let open = sqlx::query!(
        "SELECT start_time FROM breaks
         WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL
         ORDER BY start_time DESC, id DESC
         LIMIT 1",
        user,
    )
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(open) = open {
        tx.commit().await?;
        return Ok(json!({
            "already_on_break": true,
            "break_started_at": open.start_time,
            "stopped": timers::stopped_json(&stopped),
        }));
    }
    let stamp = iso(now);
    let data = json!({
        "start_time": stamp,
        "end_time": null,
        "note": note,
        "owner_device_id": ASSISTANT_DEVICE_ID,
        "created_at": stamp,
        "updated_at": stamp,
        "deleted_at": null,
    });
    writer.put(&mut tx, "breaks", &new_id(), data).await?;
    tx.commit().await?;
    Ok(json!({
        "break_started_at": stamp,
        "stopped": timers::stopped_json(&stopped),
    }))
}

/// Ends the running break. With `resume`, a break the assistant started
/// brings back what it stopped, minus tasks done or deleted meanwhile and
/// tasks already running again: the rule the app's Play follows, so nothing
/// is tracked twice.
pub async fn end(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    resume: bool,
) -> Result<Value, ToolError> {
    let mut tx = pool.begin().await?;
    let running = timers::lock_running(&mut tx, user).await?;
    let now = clock::now();
    let mut writer = Writer::new(user, columns, default);
    timers::bank_own(&mut tx, &mut writer, &running, now).await?;
    let ended = timers::end_breaks(&mut tx, &mut writer, now).await?;
    // sync can bring two running breaks; the newest is the one in force
    let Some(last) = ended.last().cloned() else {
        tx.commit().await?;
        return Ok(json!({
            "ended": false,
            "resumed": [],
            "message": "No break is running; nothing was ended.",
        }));
    };
    let by_ai = last.owner_device_id.as_deref() == Some(ASSISTANT_DEVICE_ID);
    let resumed = if resume && by_ai {
        resume_after(&mut tx, &mut writer, &last, &running, now).await?
    } else {
        Vec::new()
    };
    tx.commit().await?;
    let break_ms = clock::parse(&last.end_time)
        .zip(clock::parse(&last.start_time))
        .map_or(0, |(end, start)| (end - start).num_milliseconds());
    let mut answer = json!({
        "ended": true,
        "break_started_at": last.start_time,
        "break_ended_at": last.end_time,
        "minutes": clock::minutes(break_ms),
        "hm": clock::hm(break_ms),
        "resumed": resumed,
    });
    if resume && !by_ai {
        answer["message"] = json!(
            "This break was started in an app; that app resumes what it stopped. Start timers with start_timer."
        );
    }
    Ok(answer)
}

/// Opens an entry, owned by the assistant, for each task `brk` stopped:
/// the live, open tasks whose entries ended at the instant it started and
/// that are not running again. Their task ids and titles.
async fn resume_after(
    conn: &mut PgConnection,
    writer: &mut Writer<'_>,
    brk: &EndedBreak,
    running: &[RunningEntry],
    now: DateTime<Utc>,
) -> Result<Vec<Value>, ToolError> {
    let stopped = sqlx::query!(
        r#"SELECT DISTINCT ON (t.id) t.id, t.title
           FROM time_entries e
           JOIN tasks t ON t.id = e.task_id AND t.user_id = $1
                       AND t.deleted_at IS NULL AND t.done = 0
           JOIN projects p ON p.id = t.project_id AND p.user_id = $1
                          AND p.deleted_at IS NULL AND p.archived = 0
           WHERE e.user_id = $1 AND e.deleted_at IS NULL AND e.end_time = $2
           ORDER BY t.id"#,
        writer.user_id(),
        brk.start_time,
    )
    .fetch_all(&mut *conn)
    .await?;
    let stamp = iso(now);
    let mut resumed = Vec::new();
    for task in stopped {
        if running.iter().any(|e| e.task_id == task.id) {
            continue;
        }
        let entry = json!({
            "task_id": task.id,
            "note": "",
            "start_time": stamp,
            "end_time": null,
            "duration_ms": 0,
            "created_at": stamp,
            "updated_at": stamp,
            "deleted_at": null,
            "owner_device_id": ASSISTANT_DEVICE_ID,
            "heartbeat_at": stamp,
        });
        writer.put(conn, "time_entries", &new_id(), entry).await?;
        resumed.push(json!({"task_id": task.id, "task": task.title}));
    }
    Ok(resumed)
}
