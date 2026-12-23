//! The timer tools. The server is one more device (`ai-assistant`): it owns
//! the entries the AI starts and banks them under the same 1/N rule the
//! apps follow. Durations written here end up on invoices.
//!
//! Every mutating call is one transaction in the same order: lock the
//! user's running set, take one `now`, bank the AI's own entries at the
//! old N, then change things. An error drops the transaction, so nothing of
//! a refused call is kept.

use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool};

use super::channel::Channel;
use super::clock::{self, credited_ms, hm, iso, minutes, new_id};
use super::error::OpError;
use super::writes::Writer;
use super::{leases, reads, tasks};
use crate::capabilities::Capabilities;
use crate::schema::Columns;
use crate::task_types::tracks_time;

/// Why an assistant may not put time on a to-do.
pub const TODO_HOLDS_NO_TIME: &str = "This task is a to-do and holds no time.";

/// The longest note `start_timer` and `stop_timer` accept, in characters.
pub const NOTE_MAX_CHARS: usize = 2_000;

/// One running entry of the user, as locked by [`lock_running`].
#[derive(Debug, Clone)]
pub struct RunningEntry {
    pub id: String,
    pub task_id: String,
    pub start_time: String,
    pub duration_ms: i64,
    pub owner_device_id: Option<String>,
    pub heartbeat_at: Option<String>,
    pub note: String,
}

impl RunningEntry {
    /// The time credited as of `now` while `n` timers run.
    pub(super) fn credited(&self, now: DateTime<Utc>, n: usize) -> i64 {
        credited_ms(
            self.duration_ms,
            self.heartbeat_at.as_deref(),
            &self.start_time,
            now,
            n,
        )
    }

    pub(super) fn is_owned_by(&self, channel: Channel) -> bool {
        self.owner_device_id.as_deref() == Some(channel.device_id())
    }
}

/// What a stop wrote: the task, its title (if it still has a row) and the
/// entry's final credited time.
#[derive(Debug, Clone)]
pub struct Stopped {
    pub task_id: String,
    pub task_title: Option<String>,
    pub credited_ms: i64,
}

impl Stopped {
    fn answer(&self) -> Value {
        json!({
            "task_id": self.task_id,
            "task": self.task_title,
            "minutes": minutes(self.credited_ms),
            "hm": hm(self.credited_ms),
        })
    }
}

/// The JSON list of what stops wrote, as every answer shows it.
pub fn stopped_json(stopped: &[Stopped]) -> Value {
    Value::Array(stopped.iter().map(Stopped::answer).collect())
}

/// The namespace of the per-user advisory lock [`lock_running`] takes, so
/// it never collides with an advisory lock taken for something else.
const RUNNING_SET_LOCK: i32 = 0x4d43_5054;

/// The user's running entries, locked until the transaction ends, in a
/// fixed order so two callers (a tool and the banker) lock them alike.
///
/// Takes a per-user advisory lock first, held to the end of the transaction.
/// Locking the rows alone serialises nothing while nothing runs, so two
/// `start_timer` calls Claude issued in parallel would both see an empty set
/// and both open an entry. Every MCP transaction that changes timers or
/// tasks, and the banker, makes this call right after opening its
/// [`Writer`](super::writes::Writer), which takes a limited account's lock
/// first: the same order as the apps' uploads.
pub async fn lock_running(
    conn: &mut PgConnection,
    user: &str,
) -> Result<Vec<RunningEntry>, sqlx::Error> {
    sqlx::query_scalar!(
        r#"SELECT 1 AS "locked!" FROM pg_advisory_xact_lock($1, hashtext($2))"#,
        RUNNING_SET_LOCK,
        user,
    )
    .fetch_one(&mut *conn)
    .await?;
    sqlx::query_as!(
        RunningEntry,
        "SELECT id, task_id, start_time, duration_ms, owner_device_id, heartbeat_at, note
         FROM time_entries
         WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL
         ORDER BY start_time, id
         FOR UPDATE",
        user,
    )
    .fetch_all(conn)
    .await
}

/// Banks the AI's own entries in `running` up to `now` at the share of
/// `running.len()` timers, as an owning app's heartbeat does. Device-owned
/// entries are their owners' to bank.
pub async fn bank_own(
    conn: &mut PgConnection,
    writer: &mut Writer<'_>,
    running: &[RunningEntry],
    now: DateTime<Utc>,
) -> Result<(), OpError> {
    let n = running.len();
    let stamp = iso(now);
    let channel = writer.channel();
    for entry in running.iter().filter(|e| e.is_owned_by(channel)) {
        let data = json!({
            "duration_ms": entry.credited(now, n),
            "heartbeat_at": stamp,
            "updated_at": stamp,
        });
        writer.patch(conn, "time_entries", &entry.id, data).await?;
    }
    Ok(())
}

/// Stops `entry` at `now`, credited at the share of `n` timers, writing
/// what the app's `stopTimer` writes, and `note` in place of the entry's
/// own when given. Any device's entry may be stopped.
pub async fn stop_entry(
    conn: &mut PgConnection,
    writer: &mut Writer<'_>,
    entry: &RunningEntry,
    n: usize,
    now: DateTime<Utc>,
    note: Option<&str>,
) -> Result<Stopped, OpError> {
    // Banking an own entry first does not change this: from the banked
    // values or from these, the credit up to `now` at `n` is the same.
    let credited = entry.credited(now, n);
    let stamp = iso(now);
    let mut data = json!({
        "end_time": stamp,
        "duration_ms": credited,
        "owner_device_id": null,
        "heartbeat_at": null,
        "updated_at": stamp,
    });
    if let Some(note) = note {
        data["note"] = json!(note);
    }
    writer.patch(conn, "time_entries", &entry.id, data).await?;
    let task_title = sqlx::query_scalar!(
        "SELECT title FROM tasks WHERE user_id = $1 AND id = $2",
        writer.user_id(),
        entry.task_id,
    )
    .fetch_optional(&mut *conn)
    .await?;
    Ok(Stopped {
        task_id: entry.task_id.clone(),
        task_title,
        credited_ms: credited,
    })
}

/// Stops every entry of `task_id` in `running`, each at the old N, with
/// `note` as [`stop_entry`] takes it.
pub async fn stop_task_in(
    conn: &mut PgConnection,
    writer: &mut Writer<'_>,
    task_id: &str,
    running: &[RunningEntry],
    now: DateTime<Utc>,
    note: Option<&str>,
) -> Result<Vec<Stopped>, OpError> {
    let n = running.len();
    let mut stopped = Vec::new();
    for entry in running.iter().filter(|e| e.task_id == task_id) {
        stopped.push(stop_entry(conn, writer, entry, n, now, note).await?);
    }
    Ok(stopped)
}

/// A break [`end_breaks`] ended.
#[derive(Debug, Clone)]
pub struct EndedBreak {
    pub id: String,
    pub start_time: String,
    pub end_time: String,
    pub owner_device_id: Option<String>,
}

/// Ends every running break of the user as the app's `endFor` does: at
/// `now`, or a millisecond after its start if that is later. The breaks it
/// ended, oldest first.
pub async fn end_breaks(
    conn: &mut PgConnection,
    writer: &mut Writer<'_>,
    now: DateTime<Utc>,
) -> Result<Vec<EndedBreak>, OpError> {
    let open = sqlx::query!(
        "SELECT id, start_time, owner_device_id FROM breaks
         WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL
         ORDER BY start_time, id
         FOR UPDATE",
        writer.user_id(),
    )
    .fetch_all(&mut *conn)
    .await?;
    let mut ended = Vec::new();
    for b in open {
        let earliest = clock::parse(&b.start_time).map(|t| t + Duration::milliseconds(1));
        let end = iso(earliest.map_or(now, |earliest| earliest.max(now)));
        let data = json!({"end_time": end, "updated_at": iso(now)});
        writer.patch(conn, "breaks", &b.id, data).await?;
        ended.push(EndedBreak {
            id: b.id,
            start_time: b.start_time,
            end_time: end,
            owner_device_id: b.owner_device_id,
        });
    }
    Ok(ended)
}

/// `note` as given, or refused when too long.
pub fn valid_note(note: Option<&str>) -> Result<String, OpError> {
    let note = note.unwrap_or("");
    if note.chars().count() > NOTE_MAX_CHARS {
        return Err(OpError::Refused(format!(
            "The note must be at most {NOTE_MAX_CHARS} characters."
        )));
    }
    Ok(note.to_string())
}

/// Starts `task_id`: banks the AI's own entries, ends a running break,
/// reopens the task if done, stops every other timer unless `keep_others`,
/// and opens an entry owned by the AI. "Start X" means "I am working on X
/// now": a task already running gets all of that but no second entry.
#[allow(clippy::too_many_arguments)]
pub async fn start(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    task_id: &str,
    note: Option<&str>,
    keep_others: bool,
) -> Result<Value, OpError> {
    let note = valid_note(note)?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let running = lock_running(&mut tx, user).await?;
    let now = clock::now();
    let task = reads::task(&mut *tx, user, task_id)
        .await?
        .ok_or(OpError::NotFound("task"))?;
    if !tracks_time(&task.task_type) {
        return Err(OpError::Refused(TODO_HOLDS_NO_TIME.to_string()));
    }
    bank_own(&mut tx, &mut writer, &running, now).await?;
    let stamp = iso(now);
    let break_ended = !end_breaks(&mut tx, &mut writer, now).await?.is_empty();
    if task.done {
        tasks::set_done_flag(&mut tx, &mut writer, &task.id, false, &stamp).await?;
    }
    let mut stopped = Vec::new();
    if !keep_others {
        for entry in running.iter().filter(|e| e.task_id != task.id) {
            stopped.push(stop_entry(&mut tx, &mut writer, entry, running.len(), now, None).await?);
        }
    }
    if let Some(entry) = running.iter().find(|e| e.task_id == task.id) {
        leases::forget(&mut tx, user, &entry.id).await?;
        tx.commit().await?;
        return Ok(json!({
            "already_running": true,
            "task_id": task.id,
            "task": task.title,
            "started_at": entry.start_time,
            "stopped": stopped_json(&stopped),
            "break_ended": break_ended,
        }));
    }
    let entry = json!({
        "task_id": task.id,
        "note": note,
        "start_time": stamp,
        "end_time": null,
        "duration_ms": 0,
        "created_at": stamp,
        "updated_at": stamp,
        "deleted_at": null,
        "owner_device_id": channel.device_id(),
        "heartbeat_at": stamp,
    });
    writer
        .put(&mut tx, "time_entries", &new_id(), entry)
        .await?;
    tx.commit().await?;
    Ok(json!({
        "started": {"task_id": task.id, "task": task.title, "started_at": stamp},
        "stopped": stopped_json(&stopped),
        "break_ended": break_ended,
    }))
}

/// Stops `task_id`'s running entries, on any device, with `note` in place
/// of their own when given.
pub async fn stop_task(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    task_id: &str,
    note: Option<&str>,
) -> Result<Value, OpError> {
    let note = note.map(|n| valid_note(Some(n))).transpose()?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let running = lock_running(&mut tx, user).await?;
    let now = clock::now();
    let task = reads::task(&mut *tx, user, task_id)
        .await?
        .ok_or(OpError::NotFound("task"))?;
    bank_own(&mut tx, &mut writer, &running, now).await?;
    let stopped = stop_task_in(
        &mut tx,
        &mut writer,
        &task.id,
        &running,
        now,
        note.as_deref(),
    )
    .await?;
    tx.commit().await?;
    if stopped.is_empty() {
        return Ok(json!({
            "stopped": [],
            "message": "That task's timer is not running; nothing was stopped.",
        }));
    }
    Ok(json!({"stopped": stopped_json(&stopped)}))
}

/// Stops every running entry of the user, on every device.
pub async fn stop_all(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
) -> Result<Value, OpError> {
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let running = lock_running(&mut tx, user).await?;
    let now = clock::now();
    bank_own(&mut tx, &mut writer, &running, now).await?;
    let mut stopped = Vec::new();
    for entry in &running {
        stopped.push(stop_entry(&mut tx, &mut writer, entry, running.len(), now, None).await?);
    }
    tx.commit().await?;
    Ok(json!({"stopped": stopped_json(&stopped)}))
}

/// What runs now: each entry credited as of `now`, and who started it.
pub async fn running(pool: &PgPool, user: &str, now: DateTime<Utc>) -> Result<Value, OpError> {
    let rows = sqlx::query!(
        r#"SELECT e.id, e.task_id, e.start_time, e.duration_ms, e.owner_device_id,
                  e.heartbeat_at, t.title AS "task?", p.name AS "project?"
           FROM time_entries e
           LEFT JOIN tasks t ON t.id = e.task_id AND t.user_id = $1
           LEFT JOIN projects p ON p.id = t.project_id AND p.user_id = $1
           WHERE e.user_id = $1 AND e.end_time IS NULL AND e.deleted_at IS NULL
           ORDER BY e.start_time, e.id"#,
        user,
    )
    .fetch_all(pool)
    .await?;
    let n = rows.len();
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let credited = credited_ms(
                r.duration_ms,
                r.heartbeat_at.as_deref(),
                &r.start_time,
                now,
                n,
            );
            json!({
                "entry_id": r.id,
                "task_id": r.task_id,
                "task": r.task,
                "project": r.project,
                "started_at": r.start_time,
                "minutes": minutes(credited),
                "hm": hm(credited),
                "seconds": credited / 1000,
                "started_by": Channel::started_by_device(r.owner_device_id.as_deref()),
            })
        })
        .collect();
    let on_break = sqlx::query!(
        "SELECT start_time, note, owner_device_id FROM breaks
         WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL
         ORDER BY start_time DESC, id DESC
         LIMIT 1",
        user,
    )
    .fetch_optional(pool)
    .await?
    .map(|b| {
        let ms = clock::parse(&b.start_time).map_or(0, |t| (now - t).num_milliseconds().max(0));
        json!({
            "started_at": b.start_time,
            "minutes": minutes(ms),
            "hm": hm(ms),
            "note": b.note,
            "started_by": Channel::started_by_device(b.owner_device_id.as_deref()),
        })
    });
    Ok(json!({"running": list, "break": on_break}))
}
