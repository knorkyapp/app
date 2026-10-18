//! `get_time_totals`: tracked time between two local dates, grouped. The
//! app's report rule: an entry counts on the local day it started, chosen by
//! its `start_time` compared as a string; running entries count their
//! credit so far under the 1/N rule.

use std::collections::BTreeMap;

use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Tz;
use serde_json::{json, Value};
use sqlx::PgPool;

use super::answer::ToolError;
use super::clock::{credited_ms, day_range, hm, local_date, minutes};
use super::reads;

/// The longest range, in days counted inclusively: a leap year.
const MAX_RANGE_DAYS: i64 = 366;

/// The label of the group of time in projects without a (live) client.
const NO_CLIENT: &str = "No client";

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct TotalsArgs {
    /// The first day, inclusive, as YYYY-MM-DD.
    pub from_date: String,
    /// The last day, inclusive, as YYYY-MM-DD; at most 366 days after from_date counted inclusively.
    pub to_date: String,
    /// The user's IANA time zone, e.g. Europe/Berlin.
    pub timezone: String,
    /// "task", "project" (default), "client" or "day".
    pub group_by: Option<String>,
    /// Only time on tasks of this project (an id from list_projects).
    pub project_id: Option<String>,
    /// Only time on this task (an id from list_tasks).
    pub task_id: Option<String>,
}

#[derive(Debug, Clone, Copy)]
enum GroupBy {
    Task,
    Project,
    Client,
    Day,
}

impl GroupBy {
    fn parse(s: Option<&str>) -> Result<GroupBy, ToolError> {
        match s.unwrap_or("project") {
            "task" => Ok(GroupBy::Task),
            "project" => Ok(GroupBy::Project),
            "client" => Ok(GroupBy::Client),
            "day" => Ok(GroupBy::Day),
            _ => Err(refused("group_by must be task, project, client or day.")),
        }
    }

    fn name(self) -> &'static str {
        match self {
            GroupBy::Task => "task",
            GroupBy::Project => "project",
            GroupBy::Client => "client",
            GroupBy::Day => "day",
        }
    }
}

/// The checked arguments.
struct Query {
    from: NaiveDate,
    to: NaiveDate,
    tz: Tz,
    group_by: GroupBy,
}

pub fn refused(sentence: &str) -> ToolError {
    ToolError::Refused(sentence.to_string())
}

/// An IANA time zone, or the sentence every tool refuses a bad one with.
pub fn timezone(s: &str) -> Result<Tz, ToolError> {
    s.parse()
        .map_err(|_| refused("timezone must be an IANA time zone such as Europe/Berlin."))
}

/// A date written exactly `YYYY-MM-DD`, or a sentence naming `field`.
pub fn date(field: &str, s: &str) -> Result<NaiveDate, ToolError> {
    let shaped = s.len() == 10
        && s.bytes().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        });
    shaped
        .then(|| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok())
        .flatten()
        .ok_or_else(|| {
            ToolError::Refused(format!(
                "{field} must be a date written YYYY-MM-DD, e.g. 2026-10-05."
            ))
        })
}

/// Checks every argument before anything is read.
fn check(args: &TotalsArgs) -> Result<Query, ToolError> {
    let tz = timezone(&args.timezone)?;
    let from = date("from_date", &args.from_date)?;
    let to = date("to_date", &args.to_date)?;
    if to < from {
        return Err(refused("to_date must not be before from_date."));
    }
    if (to - from).num_days() + 1 > MAX_RANGE_DAYS {
        return Err(ToolError::Refused(format!(
            "The range from from_date to to_date must be at most {MAX_RANGE_DAYS} days."
        )));
    }
    let group_by = GroupBy::parse(args.group_by.as_deref())?;
    Ok(Query {
        from,
        to,
        tz,
        group_by,
    })
}

/// One counted entry, with what each grouping needs.
pub struct Counted {
    pub entry_id: String,
    pub credited_ms: i64,
    pub start_time: String,
    /// None while the entry runs.
    pub end_time: Option<String>,
    pub note: String,
    pub task_id: String,
    pub task: String,
    pub project_id: String,
    pub project: String,
    pub client_id: Option<String>,
    pub client: Option<String>,
}

impl Counted {
    /// The group this entry falls in: `(key, label)`; a null key for time
    /// in projects without a client.
    fn group(&self, by: GroupBy, tz: Tz) -> (Option<String>, String) {
        match by {
            GroupBy::Task => (Some(self.task_id.clone()), self.task.clone()),
            GroupBy::Project => (Some(self.project_id.clone()), self.project.clone()),
            GroupBy::Client => match (&self.client_id, &self.client) {
                (Some(id), Some(name)) => (Some(id.clone()), name.clone()),
                _ => (None, NO_CLIENT.to_string()),
            },
            GroupBy::Day => {
                // An unreadable stamp still counts, on the day it names.
                let day = local_date(&self.start_time, tz)
                    .map(|d| d.to_string())
                    .unwrap_or_else(|| self.start_time.chars().take(10).collect());
                (Some(day.clone()), day)
            }
        }
    }
}

/// The caller's live entries that started within `[from, to)`, on live
/// tasks of live projects, optionally of one project or task, each
/// credited as of `now`.
pub async fn counted(
    pool: &PgPool,
    user: &str,
    (from, to): (&str, &str),
    project_id: Option<&str>,
    task_id: Option<&str>,
    now: DateTime<Utc>,
) -> Result<Vec<Counted>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"SELECT e.id, e.start_time, e.end_time, e.note, e.duration_ms, e.heartbeat_at,
                  e.task_id, t.title AS task, t.project_id, p.name AS project,
                  c.id AS "client_id?", c.name AS "client?",
                  (SELECT count(*) FROM time_entries r
                   WHERE r.user_id = $1 AND r.end_time IS NULL AND r.deleted_at IS NULL) AS "n!"
           FROM time_entries e
           JOIN tasks t ON t.id = e.task_id AND t.user_id = $1 AND t.deleted_at IS NULL
           JOIN projects p ON p.id = t.project_id AND p.user_id = $1 AND p.deleted_at IS NULL
           LEFT JOIN clients c ON c.id = p.client_id AND c.user_id = $1 AND c.deleted_at IS NULL
           WHERE e.user_id = $1 AND e.deleted_at IS NULL
             AND e.start_time COLLATE "C" >= $2 AND e.start_time COLLATE "C" < $3
             AND ($4::text IS NULL OR t.project_id = $4)
             AND ($5::text IS NULL OR e.task_id = $5)"#,
        user,
        from,
        to,
        project_id,
        task_id,
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let n = usize::try_from(r.n).unwrap_or(0);
            let credited = if r.end_time.is_none() {
                credited_ms(
                    r.duration_ms,
                    r.heartbeat_at.as_deref(),
                    &r.start_time,
                    now,
                    n,
                )
            } else {
                r.duration_ms
            };
            Counted {
                entry_id: r.id,
                credited_ms: credited,
                start_time: r.start_time,
                end_time: r.end_time,
                note: r.note,
                task_id: r.task_id,
                task: r.task,
                project_id: r.project_id,
                project: r.project,
                client_id: r.client_id,
                client: r.client,
            }
        })
        .collect())
}

/// The groups of `entries`, sorted by label (days ascending).
fn grouped(entries: &[Counted], by: GroupBy, tz: Tz) -> Vec<Value> {
    let mut sums: BTreeMap<(Option<String>, String), i64> = BTreeMap::new();
    for e in entries {
        *sums.entry(e.group(by, tz)).or_default() += e.credited_ms;
    }
    let mut groups: Vec<((Option<String>, String), i64)> = sums.into_iter().collect();
    groups.sort_by(|((ka, la), _), ((kb, lb), _)| {
        (la.to_lowercase(), la, ka).cmp(&(lb.to_lowercase(), lb, kb))
    });
    groups
        .into_iter()
        .map(|((key, label), ms)| {
            json!({"key": key, "label": label, "minutes": minutes(ms), "hm": hm(ms)})
        })
        .collect()
}

/// Tracked time between `args.from_date` and `args.to_date` (inclusive,
/// local days in `args.timezone`), grouped, as of `now`. Read-only.
pub async fn totals(
    pool: &PgPool,
    user: &str,
    args: &TotalsArgs,
    now: DateTime<Utc>,
) -> Result<Value, ToolError> {
    let q = check(args)?;
    if let Some(id) = args.project_id.as_deref() {
        reads::project(pool, user, id)
            .await?
            .ok_or(ToolError::NotFound("project"))?;
    }
    if let Some(id) = args.task_id.as_deref() {
        reads::task(pool, user, id)
            .await?
            .ok_or(ToolError::NotFound("task"))?;
    }
    let (from, to) = day_range(q.from, q.to, q.tz);
    let entries = counted(
        pool,
        user,
        (&from, &to),
        args.project_id.as_deref(),
        args.task_id.as_deref(),
        now,
    )
    .await?;
    let total: i64 = entries.iter().map(|e| e.credited_ms).sum();
    Ok(json!({
        "from_date": q.from.to_string(),
        "to_date": q.to.to_string(),
        "timezone": args.timezone,
        "group_by": q.group_by.name(),
        "total_minutes": minutes(total),
        "total_hm": hm(total),
        "groups": grouped(&entries, q.group_by, q.tz),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(from: &str, to: &str, tz: &str, group_by: Option<&str>) -> TotalsArgs {
        TotalsArgs {
            from_date: from.to_string(),
            to_date: to.to_string(),
            timezone: tz.to_string(),
            group_by: group_by.map(str::to_string),
            project_id: None,
            task_id: None,
        }
    }

    fn refusal(a: &TotalsArgs) -> String {
        match check(a) {
            Err(e) => e.sentence(),
            Ok(_) => panic!("expected a refusal"),
        }
    }

    #[test]
    fn dates_must_be_written_exactly_as_iso_dates() {
        assert!(date("from_date", "2026-10-05").is_ok());
        for bad in [
            "2026-10-5",
            "2026/10/05",
            "05.10.2026",
            "2026-02-30",
            "",
            "+2026-10-05",
        ] {
            assert!(date("from_date", bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn each_refusal_names_its_field() {
        let tz = "Europe/Berlin";
        assert!(refusal(&args("2026-10-05", "2026-10-05", "Nowhere", None)).contains("timezone"));
        assert!(refusal(&args("x", "2026-10-05", tz, None)).contains("from_date"));
        assert!(refusal(&args("2026-10-05", "x", tz, None)).contains("to_date"));
        assert!(refusal(&args("2026-10-05", "2026-10-04", tz, None)).contains("before"));
        assert!(refusal(&args("2026-01-01", "2027-01-02", tz, None)).contains("366"));
        assert!(refusal(&args("2026-10-05", "2026-10-05", tz, Some("week"))).contains("group_by"));
    }

    #[test]
    fn a_leap_year_is_the_longest_range() {
        let tz = "UTC";
        assert!(check(&args("2028-01-01", "2028-12-31", tz, None)).is_ok());
        assert!(check(&args("2028-01-01", "2029-01-01", tz, None)).is_err());
    }

    #[test]
    fn project_is_the_default_grouping() {
        let q = check(&args("2026-10-05", "2026-10-05", "UTC", None)).unwrap();
        assert_eq!(q.group_by.name(), "project");
    }
}
