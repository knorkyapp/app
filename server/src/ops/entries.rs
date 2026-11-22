//! `add_time_entry`, `update_time_entry` and `delete_time_entry`: fixing
//! what was tracked after the fact, as the app's manual entry, entry edit
//! and delete do (`createEntry`, `updateEntry`, `deleteEntry` in
//! `src/storage/sql/entries.ts`).
//!
//! Like the app, an overlap with another entry is allowed, and so is a
//! change in a month already invoiced; the answer warns about both, so the
//! AI can tell the user. A running entry is its device's to bank and is
//! left alone: stop it first. Nothing may start or end in the future.

use chrono::{DateTime, Duration, Utc};
use chrono_tz::Tz;
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool};

use super::channel::Channel;
use super::clock::{self, hm, in_zone, iso, local_date, minutes, new_id};
use super::error::OpError;
use super::timers::TODO_HOLDS_NO_TIME;
use super::totals::{refused, timezone};
use super::writes::Writer;
use super::{reads, timers};
use crate::capabilities::Capabilities;
use crate::schema::Columns;
use crate::task_types::tracks_time;

/// The longest entry a tool writes: a day. Anything longer is almost
/// certainly a wrong date, and the user can still enter it in the app.
const MAX_ENTRY_HOURS: i64 = 24;

/// The most overlapping entries a warning lists.
const MAX_OVERLAPS: i64 = 10;

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct AddEntryArgs {
    /// The task the time was spent on (an id from list_tasks).
    pub task_id: String,
    /// When the work started: a local time in timezone (2026-10-10T09:00)
    /// or ISO 8601 with an offset.
    pub start: String,
    /// When it ended, written as start is. Give end or duration_minutes.
    pub end: Option<String>,
    /// How long it took, in minutes, 1–1440. Give end or duration_minutes.
    pub duration_minutes: Option<i64>,
    /// What was done, at most 2 000 characters; default none.
    pub note: Option<String>,
    /// The user's IANA time zone, e.g. Europe/Berlin.
    pub timezone: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct UpdateEntryArgs {
    /// The finished entry to change (an entry_id from get_day_log).
    pub entry_id: String,
    /// A new start, written as add_time_entry takes it; default unchanged.
    pub start: Option<String>,
    /// A new end; default unchanged. Not together with duration_minutes.
    pub end: Option<String>,
    /// A new length in minutes, 1–1440, kept from the (new) start; default
    /// unchanged. Not together with end.
    pub duration_minutes: Option<i64>,
    /// A new note, at most 2 000 characters; "" clears it. Default unchanged.
    pub note: Option<String>,
    /// Move the entry to this task (an id from list_tasks); default unchanged.
    pub task_id: Option<String>,
    /// The user's IANA time zone, e.g. Europe/Berlin.
    pub timezone: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct DeleteEntryArgs {
    /// The finished entry to delete (an entry_id from get_day_log).
    pub entry_id: String,
    /// The user's IANA time zone, e.g. Europe/Berlin.
    pub timezone: String,
}

/// A finished entry of the caller, on a live task of a live project.
struct Entry {
    id: String,
    task_id: String,
    start_time: String,
    end_time: Option<String>,
    note: String,
}

/// `s`, a moment the user named in `tz`, or a sentence naming `field`.
fn moment(field: &str, s: &str, tz: Tz) -> Result<DateTime<Utc>, OpError> {
    clock::parse_local(s, tz).ok_or_else(|| {
        OpError::Refused(format!(
            "{field} must be a time such as 2026-10-10T09:00 (in your time zone) or 2026-10-10T07:00:00Z, and must exist on the clock."
        ))
    })
}

fn length(duration_minutes: i64) -> Result<Duration, OpError> {
    if !(1..=MAX_ENTRY_HOURS * 60).contains(&duration_minutes) {
        return Err(OpError::Refused(format!(
            "duration_minutes must be within 1–{}.",
            MAX_ENTRY_HOURS * 60
        )));
    }
    Ok(Duration::minutes(duration_minutes))
}

/// Refuses a span that ends before it starts, lies in the future or is
/// longer than a day.
fn check_span(start: DateTime<Utc>, end: DateTime<Utc>, now: DateTime<Utc>) -> Result<(), OpError> {
    if end <= start {
        return Err(refused("The end must be after the start."));
    }
    if end > now {
        return Err(refused(
            "An entry cannot end in the future; start a timer for work going on now.",
        ));
    }
    if end - start > Duration::hours(MAX_ENTRY_HOURS) {
        return Err(OpError::Refused(format!(
            "An entry can be at most {MAX_ENTRY_HOURS} hours; split longer work, or enter it in the app."
        )));
    }
    Ok(())
}

/// The caller's live entry `id` on a live task, locked for the change.
async fn lock_entry(conn: &mut PgConnection, user: &str, id: &str) -> Result<Entry, OpError> {
    let row = sqlx::query!(
        "SELECT e.id, e.task_id, e.start_time, e.end_time, e.note
         FROM time_entries e
         JOIN tasks t ON t.id = e.task_id AND t.user_id = $1 AND t.deleted_at IS NULL
         JOIN projects p ON p.id = t.project_id AND p.user_id = $1 AND p.deleted_at IS NULL
         WHERE e.user_id = $1 AND e.id = $2 AND e.deleted_at IS NULL
         FOR UPDATE OF e",
        user,
        id,
    )
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(OpError::NotFound("time entry"))?;
    let entry = Entry {
        id: row.id,
        task_id: row.task_id,
        start_time: row.start_time,
        end_time: row.end_time,
        note: row.note,
    };
    if entry.end_time.is_none() {
        return Err(refused(
            "That entry is still running; stop its timer first (stop_timer), then correct it.",
        ));
    }
    Ok(entry)
}

/// What the answer warns about: other entries the span overlaps, and the
/// months it touches that were already invoiced for the task's client.
async fn warnings(
    conn: &mut PgConnection,
    user: &str,
    task_id: &str,
    spans: &[(String, String)],
    except: Option<&str>,
    tz: Tz,
) -> Result<Value, OpError> {
    let mut out = serde_json::Map::new();
    if let Some((start, end)) = spans.first() {
        let overlaps = sqlx::query!(
            r#"SELECT e.id, e.start_time, e.end_time, t.title
               FROM time_entries e
               JOIN tasks t ON t.id = e.task_id AND t.user_id = $1 AND t.deleted_at IS NULL
               JOIN projects p ON p.id = t.project_id AND p.user_id = $1 AND p.deleted_at IS NULL
               WHERE e.user_id = $1 AND e.deleted_at IS NULL
                 AND ($4::text IS NULL OR e.id <> $4)
                 AND e.start_time COLLATE "C" < $3
                 AND (e.end_time IS NULL OR e.end_time COLLATE "C" > $2)
               ORDER BY e.start_time, e.id
               LIMIT $5"#,
            user,
            start,
            end,
            except,
            MAX_OVERLAPS,
        )
        .fetch_all(&mut *conn)
        .await?;
        if !overlaps.is_empty() {
            let list: Vec<Value> = overlaps
                .into_iter()
                .map(|o| {
                    json!({
                        "entry_id": o.id,
                        "task": o.title,
                        "started_at": in_zone(&o.start_time, tz),
                        "ended_at": o.end_time.as_deref().map(|t| in_zone(t, tz)),
                    })
                })
                .collect();
            out.insert("overlaps".into(), json!(list));
        }
    }
    let mut months: Vec<String> = spans
        .iter()
        .filter_map(|(start, _)| local_date(start, tz))
        .map(|d| d.format("%Y-%m").to_string())
        .collect();
    months.dedup();
    let invoiced = sqlx::query!(
        r#"SELECT DISTINCT x.month, c.name AS client
           FROM invoice_exports x
           JOIN tasks t ON t.user_id = $1 AND t.id = $2
           JOIN projects p ON p.id = t.project_id AND p.user_id = $1
           JOIN clients c ON c.id = x.client_id AND c.user_id = $1
           WHERE x.user_id = $1 AND x.deleted_at IS NULL
             AND x.client_id = p.client_id AND x.month = ANY($3)
           ORDER BY x.month"#,
        user,
        task_id,
        &months,
    )
    .fetch_all(&mut *conn)
    .await?;
    if !invoiced.is_empty() {
        let list: Vec<Value> = invoiced
            .into_iter()
            .map(|i| json!({"month": i.month, "client": i.client}))
            .collect();
        out.insert("invoiced_months".into(), json!(list));
    }
    Ok(Value::Object(out))
}

/// The entry as an answer shows it.
async fn entry_json(
    conn: &mut PgConnection,
    user: &str,
    id: &str,
    tz: Tz,
) -> Result<Value, OpError> {
    let e = sqlx::query!(
        r#"SELECT e.id, e.task_id, t.title AS "task?", e.start_time, e.end_time,
                  e.duration_ms, e.note, e.deleted_at
           FROM time_entries e
           LEFT JOIN tasks t ON t.id = e.task_id AND t.user_id = $1
           WHERE e.user_id = $1 AND e.id = $2"#,
        user,
        id,
    )
    .fetch_one(&mut *conn)
    .await?;
    Ok(json!({
        "entry_id": e.id,
        "task_id": e.task_id,
        "task": e.task,
        "started_at": in_zone(&e.start_time, tz),
        "ended_at": e.end_time.as_deref().map(|t| in_zone(t, tz)),
        "minutes": minutes(e.duration_ms),
        "hm": hm(e.duration_ms),
        "note": e.note,
        "deleted": e.deleted_at.is_some(),
    }))
}

/// A finished entry on a live task of `user`, as the app's manual entry
/// writes it: no owner, no heartbeat, the full span credited.
pub async fn add(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &AddEntryArgs,
    now: DateTime<Utc>,
) -> Result<Value, OpError> {
    let tz = timezone(&args.timezone)?;
    let note = timers::valid_note(args.note.as_deref())?;
    let start = moment("start", &args.start, tz)?;
    let end = match (&args.end, args.duration_minutes) {
        (Some(end), None) => moment("end", end, tz)?,
        (None, Some(m)) => start + length(m)?,
        _ => return Err(refused("Give either end or duration_minutes.")),
    };
    check_span(start, end, now)?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let task = reads::task(&mut *tx, user, &args.task_id)
        .await?
        .ok_or(OpError::NotFound("task"))?;
    if !tracks_time(&task.task_type) {
        return Err(refused(TODO_HOLDS_NO_TIME));
    }
    let (start, end, stamp) = (iso(start), iso(end), iso(now));
    let duration_ms =
        (clock::parse(&end).unwrap() - clock::parse(&start).unwrap()).num_milliseconds();
    let id = new_id();
    writer
        .put(
            &mut tx,
            "time_entries",
            &id,
            json!({
                "task_id": task.id,
                "note": note,
                "start_time": start,
                "end_time": end,
                "duration_ms": duration_ms,
                "created_at": stamp,
                "updated_at": stamp,
                "deleted_at": null,
                "owner_device_id": null,
                "heartbeat_at": null,
            }),
        )
        .await?;
    let warn = warnings(&mut tx, user, &task.id, &[(start, end)], Some(&id), tz).await?;
    let entry = entry_json(&mut tx, user, &id, tz).await?;
    tx.commit().await?;
    Ok(json!({"entry": entry, "warnings": warn}))
}

/// Changes what was asked of a finished entry, as the app's entry edit
/// does: only the fields that change are written, and the credited time is
/// the span when either end moves (a note or a task change keeps it).
pub async fn update(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &UpdateEntryArgs,
    now: DateTime<Utc>,
) -> Result<Value, OpError> {
    let tz = timezone(&args.timezone)?;
    let note = args
        .note
        .as_deref()
        .map(|n| timers::valid_note(Some(n)))
        .transpose()?;
    if args.end.is_some() && args.duration_minutes.is_some() {
        return Err(refused("Give either end or duration_minutes, not both."));
    }
    let new_start = args
        .start
        .as_deref()
        .map(|s| moment("start", s, tz))
        .transpose()?;
    let new_end = args
        .end
        .as_deref()
        .map(|s| moment("end", s, tz))
        .transpose()?;
    let new_length = args.duration_minutes.map(length).transpose()?;

    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let entry = lock_entry(&mut tx, user, &args.entry_id).await?;
    let task_id = match args.task_id.as_deref() {
        Some(id) => {
            let task = reads::task(&mut *tx, user, id)
                .await?
                .ok_or(OpError::NotFound("task"))?;
            if task.id != entry.task_id && !tracks_time(&task.task_type) {
                return Err(refused(TODO_HOLDS_NO_TIME));
            }
            task.id
        }
        None => entry.task_id.clone(),
    };
    let unreadable = || refused("That entry's stored times cannot be read; correct it in the app.");
    let old_start = clock::parse(&entry.start_time).ok_or_else(unreadable)?;
    let old_end = entry
        .end_time
        .as_deref()
        .and_then(clock::parse)
        .ok_or_else(unreadable)?;
    let start = new_start.unwrap_or(old_start);
    let end = match (new_end, new_length) {
        (Some(end), _) => end,
        (None, Some(length)) => start + length,
        (None, None) => old_end,
    };
    let moved = start != old_start || end != old_end;
    if moved {
        check_span(start, end, now)?;
    }

    let mut data = serde_json::Map::new();
    if task_id != entry.task_id {
        data.insert("task_id".into(), json!(task_id));
    }
    if let Some(note) = note.filter(|n| *n != entry.note) {
        data.insert("note".into(), json!(note));
    }
    if moved {
        data.insert("start_time".into(), json!(iso(start)));
        data.insert("end_time".into(), json!(iso(end)));
        data.insert(
            "duration_ms".into(),
            json!((end - start).num_milliseconds()),
        );
    }
    let changed = !data.is_empty();
    if changed {
        data.insert("updated_at".into(), json!(iso(now)));
        writer
            .patch(&mut tx, "time_entries", &entry.id, Value::Object(data))
            .await?;
    }
    // the month it left matters as much as the one it lands in
    let spans = [
        (iso(start), iso(end)),
        (entry.start_time.clone(), iso(old_end)),
    ];
    let warn = if changed {
        warnings(&mut tx, user, &task_id, &spans, Some(&entry.id), tz).await?
    } else {
        json!({})
    };
    let answer = entry_json(&mut tx, user, &entry.id, tz).await?;
    tx.commit().await?;
    let mut out = json!({"entry": answer, "changed": changed, "warnings": warn});
    if !changed {
        out["message"] = json!("Nothing to change: the entry already reads that way.");
    }
    Ok(out)
}

/// Deletes a finished entry the way the app does: a soft delete, which
/// syncs to every device.
pub async fn delete(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &DeleteEntryArgs,
    now: DateTime<Utc>,
) -> Result<Value, OpError> {
    let tz = timezone(&args.timezone)?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let entry = lock_entry(&mut tx, user, &args.entry_id).await?;
    let stamp = iso(now);
    writer
        .patch(
            &mut tx,
            "time_entries",
            &entry.id,
            json!({"deleted_at": stamp, "updated_at": stamp}),
        )
        .await?;
    let span = (
        entry.start_time.clone(),
        entry.end_time.clone().unwrap_or_default(),
    );
    let mut warn = warnings(&mut tx, user, &entry.task_id, &[span], Some(&entry.id), tz).await?;
    // what it overlapped no longer matters once it is gone
    if let Some(w) = warn.as_object_mut() {
        w.remove("overlaps");
    }
    let answer = entry_json(&mut tx, user, &entry.id, tz).await?;
    tx.commit().await?;
    Ok(json!({"deleted": answer, "warnings": warn}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> DateTime<Utc> {
        clock::parse(s).unwrap()
    }

    #[test]
    fn a_span_must_run_forward_end_by_now_and_last_at_most_a_day() {
        let now = at("2026-10-10T12:00:00Z");
        assert!(check_span(at("2026-10-10T09:00:00Z"), at("2026-10-10T11:00:00Z"), now).is_ok());
        assert!(check_span(at("2026-10-10T09:00:00Z"), at("2026-10-10T09:00:00Z"), now).is_err());
        assert!(check_span(at("2026-10-10T11:00:00Z"), at("2026-10-10T12:00:01Z"), now).is_err());
        assert!(check_span(at("2026-10-08T11:00:00Z"), at("2026-10-09T11:00:01Z"), now).is_err());
        assert!(check_span(at("2026-10-08T11:00:00Z"), at("2026-10-09T11:00:00Z"), now).is_ok());
    }

    #[test]
    fn a_length_is_one_minute_to_a_day() {
        assert!(length(0).is_err());
        assert_eq!(length(90).unwrap(), Duration::minutes(90));
        assert!(length(1441).is_err());
    }
}
