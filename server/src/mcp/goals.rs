//! `get_goal_progress`: how much is left of each monthly goal, and what it
//! asks of today and of each working day after it. The app's month plan
//! (`monthPlan` in `src/utils/workGoal.ts`), so the AI and the app agree:
//! a client's time counts on the local day it started, running timers with
//! their credit so far, and the working days are Monday to Friday unless
//! the user switched a day in the month plan.

use std::collections::HashMap;

use chrono::{DateTime, Datelike, Months, NaiveDate, Utc, Weekday};
use chrono_tz::Tz;
use serde_json::{json, Value};
use sqlx::PgPool;

use super::answer::ToolError;
use super::clock::{day_range, hm, local_date, minutes};
use super::reads::{self, ClientGoalRow};
use super::totals;

const MINUTE_MS: f64 = 60_000.0;

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct GoalProgressArgs {
    /// The user's IANA time zone, e.g. Europe/Berlin.
    pub timezone: String,
    /// Only this client (an id from list_clients); default every
    /// non-archived client with goals.
    pub client_id: Option<String>,
}

/// One goal measured against the month so far.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GoalPlan {
    pub target_ms: f64,
    /// max(0, target − tracked).
    pub remaining_ms: f64,
    pub reached: bool,
    /// Today's share as the day began: what was missing at midnight over the
    /// working days from today on. 0 on a day off.
    pub today_share_ms: f64,
    /// What is left of today's share, never below 0.
    pub today_left_ms: f64,
    /// What each working day after today owes; with none after today, what
    /// today still owes.
    pub per_day_ms: f64,
}

/// `monthPlan`'s arithmetic. `month_ms` includes `today_ms`; `days_left`
/// counts the working days from today on, today included when it is one.
pub fn plan(
    month_ms: f64,
    today_ms: f64,
    target_minutes: i64,
    days_left: u32,
    today_working: bool,
) -> GoalPlan {
    let target_ms = target_minutes as f64 * MINUTE_MS;
    let remaining_ms = (target_ms - month_ms).max(0.0);
    // Hours on a day off count for the month, but there is no share of
    // today's for them to come off.
    let today_ms = if today_working { today_ms } else { 0.0 };
    let start_share_ms = if days_left > 0 {
        (target_ms - month_ms + today_ms).max(0.0) / f64::from(days_left)
    } else {
        0.0
    };
    let today_left_ms = if today_working {
        (start_share_ms - today_ms).max(0.0)
    } else {
        0.0
    };
    let after_today = days_left - u32::from(today_working && days_left > 0);
    let per_day_ms = if after_today > 0 {
        (remaining_ms - today_left_ms) / f64::from(after_today)
    } else {
        today_left_ms
    };
    GoalPlan {
        target_ms,
        remaining_ms,
        reached: month_ms >= target_ms,
        today_share_ms: if today_working { start_share_ms } else { 0.0 },
        today_left_ms,
        per_day_ms,
    }
}

/// Every day of `today`'s month, each with whether it is a working day:
/// Monday to Friday, unless `changed` says otherwise.
pub fn working_days(today: NaiveDate, changed: &HashMap<String, bool>) -> Vec<(NaiveDate, bool)> {
    let first = today.with_day(1).expect("every month has a first day");
    let next = first + Months::new(1);
    first
        .iter_days()
        .take_while(|d| *d < next)
        .map(|d| {
            let weekday = !matches!(d.weekday(), Weekday::Sat | Weekday::Sun);
            (d, *changed.get(&d.to_string()).unwrap_or(&weekday))
        })
        .collect()
}

/// The days of `month` ("YYYY-MM") the user switched, the newest row of a
/// day counting as the app does.
async fn changed_days(
    pool: &PgPool,
    user: &str,
    month: &str,
) -> Result<HashMap<String, bool>, sqlx::Error> {
    let rows = sqlx::query!(
        "SELECT DISTINCT ON (day) day, working FROM working_days
         WHERE user_id = $1 AND deleted_at IS NULL AND left(day, 7) = $2
         ORDER BY day, updated_at DESC, id DESC",
        user,
        month,
    )
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(|r| (r.day, r.working != 0)).collect())
}

/// `ms` as whole minutes and `h:mm`, under `<name>_minutes` and `<name>_hm`.
fn time(out: &mut serde_json::Map<String, Value>, name: &str, ms: f64) {
    let ms = ms.round() as i64;
    out.insert(format!("{name}_minutes"), json!(minutes(ms)));
    out.insert(format!("{name}_hm"), json!(hm(ms)));
}

fn goal_json(goal: &ClientGoalRow, p: &GoalPlan) -> Value {
    let mut out = serde_json::Map::new();
    out.insert("id".into(), json!(goal.goal_id));
    out.insert("label".into(), json!(goal.label));
    time(&mut out, "target", p.target_ms);
    time(&mut out, "remaining", p.remaining_ms);
    out.insert("reached".into(), json!(p.reached));
    time(&mut out, "today_share", p.today_share_ms);
    time(&mut out, "today_left", p.today_left_ms);
    time(&mut out, "per_day_after_today", p.per_day_ms);
    Value::Object(out)
}

/// Each client's goals measured against this month in `args.timezone`, as
/// of `now`. Read-only.
pub async fn progress(
    pool: &PgPool,
    user: &str,
    args: &GoalProgressArgs,
    now: DateTime<Utc>,
) -> Result<Value, ToolError> {
    let tz: Tz = args.timezone.parse().map_err(|_| {
        ToolError::Refused("timezone must be an IANA time zone such as Europe/Berlin.".into())
    })?;
    let client_id = args.client_id.as_deref();
    let named = match client_id {
        Some(id) => Some(
            reads::client(pool, user, id)
                .await?
                .ok_or(ToolError::NotFound("client"))?,
        ),
        None => None,
    };

    let today = now.with_timezone(&tz).date_naive();
    let month = today.format("%Y-%m").to_string();
    let days = working_days(today, &changed_days(pool, user, &month).await?);
    let today_working = days.iter().any(|(d, w)| *d == today && *w);
    let days_left = days.iter().filter(|(d, w)| *d >= today && *w).count() as u32;
    let total_days = days.iter().filter(|(_, w)| *w).count();

    // Each client's time this month, and today's part of it.
    let (first, last) = (days[0].0, days[days.len() - 1].0);
    let (from, to) = day_range(first, last, tz);
    let entries = totals::counted(pool, user, (&from, &to), None, None, now).await?;
    let mut tracked: HashMap<String, (i64, i64)> = HashMap::new();
    for e in entries {
        let Some(cid) = e.client_id else { continue };
        let sums = tracked.entry(cid).or_default();
        sums.0 += e.credited_ms;
        if local_date(&e.start_time, tz) == Some(today) {
            sums.1 += e.credited_ms;
        }
    }

    // Goals grouped by client; the read returns them client by client.
    let mut clients: Vec<(String, String, Vec<ClientGoalRow>)> = Vec::new();
    for row in reads::goals_by_client(pool, user, client_id).await? {
        match clients.last_mut() {
            Some((id, _, goals)) if *id == row.client_id => goals.push(row),
            _ => clients.push((row.client_id.clone(), row.client.clone(), vec![row])),
        }
    }
    if let (Some(c), true) = (named, clients.is_empty()) {
        clients.push((c.id, c.name, Vec::new()));
    }

    let clients: Vec<Value> = clients
        .into_iter()
        .map(|(id, name, goals)| {
            let (month_ms, today_ms) = tracked.get(&id).copied().unwrap_or_default();
            let mut out = serde_json::Map::new();
            out.insert("client_id".into(), json!(id));
            out.insert("client".into(), json!(name));
            time(&mut out, "tracked_this_month", month_ms as f64);
            time(&mut out, "tracked_today", today_ms as f64);
            let goals: Vec<Value> = goals
                .iter()
                .map(|g| {
                    let p = plan(
                        month_ms as f64,
                        today_ms as f64,
                        g.minutes,
                        days_left,
                        today_working,
                    );
                    goal_json(g, &p)
                })
                .collect();
            out.insert("goals".into(), json!(goals));
            Value::Object(out)
        })
        .collect();

    Ok(json!({
        "month": month,
        "today": today.to_string(),
        "timezone": args.timezone,
        "today_is_working_day": today_working,
        "working_days_in_month": total_days,
        "working_days_left_including_today": days_left,
        "clients": clients,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: f64 = 3_600_000.0;

    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 1.0, "{a} is not {b}");
    }

    // The cases of `monthPlan` in src/utils/workGoal.test.ts: 30 h a month,
    // 10 working days left, today one of them.

    #[test]
    fn whats_missing_spreads_over_the_days_left() {
        let p = plan(10.0 * H, 0.0, 1800, 10, true);
        close(p.remaining_ms, 20.0 * H);
        close(p.per_day_ms, 2.0 * H);
        close(p.today_left_ms, 2.0 * H);
        assert!(!p.reached);
    }

    #[test]
    fn todays_hours_come_off_todays_share_alone() {
        let p = plan(11.0 * H, 1.0 * H, 1800, 10, true);
        close(p.today_share_ms, 2.0 * H);
        close(p.today_left_ms, 1.0 * H);
        close(p.per_day_ms, 2.0 * H);
    }

    #[test]
    fn a_surplus_today_lightens_the_days_ahead() {
        let p = plan(15.0 * H, 5.0 * H, 1800, 10, true);
        close(p.today_left_ms, 0.0);
        close(p.per_day_ms, 15.0 * H / 9.0);
    }

    #[test]
    fn a_day_off_today_leaves_the_plan_to_the_days_ahead() {
        let p = plan(13.0 * H, 3.0 * H, 1800, 9, false);
        close(p.today_share_ms, 0.0);
        close(p.today_left_ms, 0.0);
        close(p.per_day_ms, 17.0 * H / 9.0);
    }

    #[test]
    fn a_reached_goal_asks_nothing() {
        let p = plan(30.0 * H, 0.0, 1800, 10, true);
        assert!(p.reached);
        close(p.remaining_ms, 0.0);
        close(p.per_day_ms, 0.0);
        close(p.today_left_ms, 0.0);
    }

    #[test]
    fn the_last_working_day_owes_everything_left() {
        let p = plan(0.0, 0.0, 60, 1, true);
        close(p.per_day_ms, 1.0 * H);
        close(p.today_left_ms, 1.0 * H);
    }

    #[test]
    fn no_working_day_left_divides_by_nothing() {
        let p = plan(0.0, 0.0, 1800, 0, false);
        close(p.per_day_ms, 0.0);
        close(p.remaining_ms, 30.0 * H);
    }

    #[test]
    fn working_days_are_weekdays_unless_switched() {
        let today = NaiveDate::from_ymd_opt(2026, 7, 20).unwrap();
        let changed = HashMap::from([
            ("2026-07-04".to_string(), true),  // a Saturday switched on
            ("2026-07-21".to_string(), false), // a Tuesday switched off
        ]);
        let days = working_days(today, &changed);
        assert_eq!(days.len(), 31);
        assert_eq!(days.iter().filter(|(_, w)| *w).count(), 23);
        let left = days.iter().filter(|(d, w)| *d >= today && *w).count();
        assert_eq!(left, 9);
    }
}
