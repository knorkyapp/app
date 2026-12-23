//! Timers that end with the program that started them. An add-on of a coding
//! agent cannot reach the server any more when its session closes, so it says
//! every few minutes that its timers are still in use ([`keep`]). When it
//! falls silent for [`SILENCE_MINUTES`], the banker's loop ends them ([`end_silent`])
//! at the moment they were last kept, with the time credited until then: what
//! ran on afterwards was nobody's work.
//!
//! Only a timer that was kept at least once can end this way. One that Claude
//! started without an add-on, or a person in the app, runs until it is stopped.

use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool};

use super::channel::Channel;
use super::clock::iso;
use super::error::OpError;
use super::timers::{lock_running, RunningEntry};
use super::writes::Writer;
use crate::capabilities::Capabilities;
use crate::schema::Columns;

/// How long a kept timer's starter may be silent, in minutes.
pub const SILENCE_MINUTES: i64 = 10;
/// The most tasks one call names.
const TASKS_MAX: usize = 50;

/// Which timers are still in use.
#[derive(Debug, Clone, serde::Deserialize, schemars::JsonSchema)]
pub struct KeepTimers {
    /// The tasks whose running timers are still in use, 1 to 50 (ids from
    /// start_timer).
    pub task_ids: Vec<String>,
}

/// Notes that the running timers of `args.task_ids` are still in use. Only
/// those started through `channel` count: a timer an app runs is not the
/// caller's to end. Answers the tasks whose timers were kept.
///
/// `clock` is asked under the running set's lock: a time from before the wait
/// for it could lie before the start of a timer begun meanwhile.
pub async fn keep(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &KeepTimers,
    clock: impl Fn() -> DateTime<Utc>,
) -> Result<Value, OpError> {
    if args.task_ids.is_empty() || args.task_ids.len() > TASKS_MAX {
        return Err(OpError::Refused(format!(
            "task_ids must name 1 to {TASKS_MAX} tasks."
        )));
    }
    let mut tx = pool.begin().await?;
    Writer::open(&mut tx, user, channel, columns, default).await?;
    let running = lock_running(&mut tx, user).await?;
    let now = clock();
    let mut kept = Vec::new();
    for entry in running
        .iter()
        .filter(|e| e.is_owned_by(channel) && args.task_ids.contains(&e.task_id))
    {
        sqlx::query(
            "INSERT INTO timer_leases (user_id, entry_id, seen_at, duration_ms)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (user_id, entry_id)
             DO UPDATE SET seen_at = EXCLUDED.seen_at, duration_ms = EXCLUDED.duration_ms",
        )
        .bind(user)
        .bind(&entry.id)
        .bind(now)
        .bind(entry.credited(now, running.len()))
        .execute(&mut *tx)
        .await?;
        kept.push(entry.task_id.clone());
    }
    tx.commit().await?;
    Ok(json!({ "kept": kept }))
}

/// Forgets who kept `entry_id`: it was started anew, so an earlier starter's
/// silence says nothing about it any more.
pub async fn forget(conn: &mut PgConnection, user: &str, entry_id: &str) -> Result<(), OpError> {
    sqlx::query("DELETE FROM timer_leases WHERE user_id = $1 AND entry_id = $2")
        .bind(user)
        .bind(entry_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Ends every user's timers whose starter has been silent for too long, and
/// forgets the leases of timers that no longer run. One user's failure is
/// logged and does not stop the others.
pub async fn end_silent(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    now: DateTime<Utc>,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "DELETE FROM timer_leases l WHERE NOT EXISTS (
           SELECT 1 FROM time_entries e
           WHERE e.user_id = l.user_id AND e.id = l.entry_id
             AND e.end_time IS NULL AND e.deleted_at IS NULL)",
    )
    .execute(pool)
    .await?;
    let users: Vec<String> =
        sqlx::query_scalar("SELECT DISTINCT user_id FROM timer_leases WHERE seen_at < $1")
            .bind(silent_since(now))
            .fetch_all(pool)
            .await?;
    for user in users {
        for channel in Channel::ALL {
            if let Err(err) = end_silent_of(pool, columns, default, &user, channel, now).await {
                tracing::warn!(user = %user, error = ?err, "leases: could not end a silent timer");
            }
        }
    }
    Ok(())
}

/// [`end_silent`] for the timers `user` runs through `channel`. The leases are
/// read under the running set's lock, so one kept a moment ago stays.
pub async fn end_silent_of(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    now: DateTime<Utc>,
) -> Result<(), OpError> {
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let running = lock_running(&mut tx, user).await?;
    for entry in running.iter().filter(|e| e.is_owned_by(channel)) {
        end_if_silent(&mut tx, &mut writer, entry, running.len(), now).await?;
    }
    tx.commit().await?;
    Ok(())
}

async fn end_if_silent(
    conn: &mut PgConnection,
    writer: &mut Writer<'_>,
    entry: &RunningEntry,
    n: usize,
    now: DateTime<Utc>,
) -> Result<(), OpError> {
    let lease: Option<(DateTime<Utc>, i64)> = sqlx::query_as(
        "SELECT seen_at, duration_ms FROM timer_leases
         WHERE user_id = $1 AND entry_id = $2 AND seen_at < $3",
    )
    .bind(writer.user_id())
    .bind(&entry.id)
    .bind(silent_since(now))
    .fetch_optional(&mut *conn)
    .await?;
    let Some((seen_at, duration_ms)) = lease else {
        return Ok(());
    };
    // The banker credited it past that moment: back to what it was then, or to
    // less, should the time have been corrected downwards since.
    let data = json!({
        "end_time": iso(seen_at),
        "duration_ms": duration_ms.min(entry.credited(now, n)),
        "owner_device_id": null,
        "heartbeat_at": null,
        "updated_at": iso(now),
    });
    writer.patch(conn, "time_entries", &entry.id, data).await
}

fn silent_since(now: DateTime<Utc>) -> DateTime<Utc> {
    now - Duration::minutes(SILENCE_MINUTES)
}
