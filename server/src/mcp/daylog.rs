//! `get_day_log`: the time entries themselves between two local dates —
//! what was worked on, when, and the notes — for stand-ups and timesheets.
//! The same entries `get_time_totals` sums: started within the range, on
//! live tasks of live projects, running ones with their credit so far.

use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sqlx::PgPool;

use super::answer::ToolError;
use super::clock::{day_range, hm, in_zone, local_date, minutes};
use super::reads;
use super::totals::{self, date, refused};

/// The longest range, in days counted inclusively: a month.
const MAX_RANGE_DAYS: i64 = 31;

/// The most entries one answer lists; a range holding more says so.
const MAX_ENTRIES: usize = 500;

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct DayLogArgs {
    /// The first day, inclusive, as YYYY-MM-DD.
    pub from_date: String,
    /// The last day, inclusive, as YYYY-MM-DD; default from_date. At most 31 days counted inclusively.
    pub to_date: Option<String>,
    /// The user's IANA time zone, e.g. Europe/Berlin.
    pub timezone: String,
    /// Only entries of this client's projects (an id from list_clients).
    pub client_id: Option<String>,
    /// Only entries of this project's tasks (an id from list_projects).
    pub project_id: Option<String>,
}

/// The entries between `args.from_date` and `args.to_date` (local days in
/// `args.timezone`), oldest first, with a total per day, as of `now`.
/// Read-only.
pub async fn log(
    pool: &PgPool,
    user: &str,
    args: &DayLogArgs,
    now: DateTime<Utc>,
) -> Result<Value, ToolError> {
    let tz = totals::timezone(&args.timezone)?;
    let from = date("from_date", &args.from_date)?;
    let to = match args.to_date.as_deref() {
        Some(s) => date("to_date", s)?,
        None => from,
    };
    if to < from {
        return Err(refused("to_date must not be before from_date."));
    }
    if (to - from).num_days() + 1 > MAX_RANGE_DAYS {
        return Err(ToolError::Refused(format!(
            "The range from from_date to to_date must be at most {MAX_RANGE_DAYS} days."
        )));
    }
    if let Some(id) = args.client_id.as_deref() {
        reads::client(pool, user, id)
            .await?
            .ok_or(ToolError::NotFound("client"))?;
    }
    if let Some(id) = args.project_id.as_deref() {
        reads::project(pool, user, id)
            .await?
            .ok_or(ToolError::NotFound("project"))?;
    }

    let (start, end) = day_range(from, to, tz);
    let mut entries = totals::counted(
        pool,
        user,
        (&start, &end),
        args.project_id.as_deref(),
        None,
        now,
    )
    .await?;
    if let Some(id) = args.client_id.as_deref() {
        entries.retain(|e| e.client_id.as_deref() == Some(id));
    }
    entries.sort_by(|a, b| (&a.start_time, &a.entry_id).cmp(&(&b.start_time, &b.entry_id)));

    // An unreadable stamp still counts, on the day it names.
    let day_of = |stamp: &str| {
        local_date(stamp, tz)
            .map(|d| d.to_string())
            .unwrap_or_else(|| stamp.chars().take(10).collect())
    };
    let mut days: BTreeMap<String, i64> = BTreeMap::new();
    for e in &entries {
        *days.entry(day_of(&e.start_time)).or_default() += e.credited_ms;
    }
    let total: i64 = entries.iter().map(|e| e.credited_ms).sum();
    let truncated = entries.len() > MAX_ENTRIES;
    let listed: Vec<Value> = entries
        .iter()
        .take(MAX_ENTRIES)
        .map(|e| {
            json!({
                "entry_id": e.entry_id,
                "day": day_of(&e.start_time),
                "started_at": in_zone(&e.start_time, tz),
                "ended_at": e.end_time.as_deref().map(|t| in_zone(t, tz)),
                "running": e.end_time.is_none(),
                "minutes": minutes(e.credited_ms),
                "hm": hm(e.credited_ms),
                "task_id": e.task_id,
                "task": e.task,
                "project": e.project,
                "client": e.client,
                "note": e.note,
            })
        })
        .collect();
    let days: Vec<Value> = days
        .into_iter()
        .map(|(day, ms)| json!({"day": day, "minutes": minutes(ms), "hm": hm(ms)}))
        .collect();
    let mut answer = json!({
        "from_date": from.to_string(),
        "to_date": to.to_string(),
        "timezone": args.timezone,
        "total_minutes": minutes(total),
        "total_hm": hm(total),
        "days": days,
        "entries": listed,
    });
    if truncated {
        answer["message"] = json!(format!(
            "Only the first {MAX_ENTRIES} of {} entries are listed; ask for a shorter range to see the rest. The totals count every entry.",
            entries.len()
        ));
    }
    Ok(answer)
}
