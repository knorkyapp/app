//! `get_goal_progress`: how much is left of each monthly goal, and what it
//! asks of today and of each working day after it. The app's month plan
//! (`monthPlan` in `src/utils/workGoal.ts`), so the AI and the app agree:
//! a client's time counts on the local day it started, running timers with
//! their credit so far, the working days are Monday to Friday unless the
//! user switched a day in the month plan, and a day with an own time asks
//! for exactly that, the rest of the goal spread over the other days.

use std::collections::HashMap;

use chrono::{DateTime, Datelike, Duration, Months, NaiveDate, Utc, Weekday};
use serde_json::{json, Value};
use sqlx::PgPool;

use super::clock::{day_range, hm, local_date, minutes};
use super::error::OpError;
use super::reads::{self, ClientGoalRow};
use super::totals;

const MINUTE_MS: f64 = 60_000.0;

/// Average weeks per month: a monthly target spread evenly over its weeks.
/// `WEEKS_PER_MONTH` in `src/utils/workGoal.ts`.
const WEEKS_PER_MONTH: f64 = 52.0 / 12.0;

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct GoalProgressArgs {
    /// The user's IANA time zone, e.g. Europe/Berlin.
    pub timezone: String,
    /// Only this client (an id from list_clients); default every
    /// non-archived client with goals.
    pub client_id: Option<String>,
    /// A month gone by, as YYYY-MM, to see how it ended; default this month.
    pub month: Option<String>,
    /// The first day of the user's week, "monday" (default) or "sunday",
    /// as set in the app.
    pub week_start: Option<String>,
}

/// One goal as this week's target, the two ways the app's week bar shows it
/// (`src/utils/weekCatchUp.ts`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WeekTarget {
    /// What the week should reach in all.
    pub target_ms: f64,
    /// What it should have reached by the end of today; None when the week
    /// has no working day.
    pub by_today_ms: Option<f64>,
}

/// The days of the week holding `today` that start on `week_start`.
pub fn week_of(today: NaiveDate, week_start: Weekday) -> Vec<NaiveDate> {
    let back = (7 + today.weekday().num_days_from_monday() - week_start.num_days_from_monday()) % 7;
    let first = today - Duration::days(i64::from(back));
    first.iter_days().take(7).collect()
}

/// Whether a day of `week` is a working day: a day of `month` as `month`
/// says, any other (the week runs over the month's edge) Monday to Friday.
fn week_working(day: NaiveDate, month: &[(NaiveDate, bool)]) -> bool {
    month.iter().find(|(d, _)| *d == day).map_or(
        !matches!(day.weekday(), Weekday::Sat | Weekday::Sun),
        |(_, w)| *w,
    )
}

/// `plainWeekTargets`: the month spread evenly over its weeks, whatever the
/// weeks before did; "by today" is its share of the week's working days
/// gone, today included.
pub fn even_week(
    goal_minutes: i64,
    week: &[NaiveDate],
    month: &[(NaiveDate, bool)],
    today: NaiveDate,
) -> WeekTarget {
    let target_ms = goal_minutes as f64 / WEEKS_PER_MONTH * MINUTE_MS;
    let working: Vec<&NaiveDate> = week.iter().filter(|d| week_working(**d, month)).collect();
    let done = working.iter().filter(|d| ***d <= today).count();
    WeekTarget {
        target_ms,
        by_today_ms: (!working.is_empty())
            .then_some(target_ms * done as f64 / working.len() as f64),
    }
}

/// `catchUpWeekTargets`: what this week has to reach for the month to be on
/// an even pace over its working days by the week's last day, less what the
/// month already has. `week_ms` is part of `month_ms`.
pub fn catch_up_week(
    goal_minutes: i64,
    week_ms: f64,
    month_ms: f64,
    week: &[NaiveDate],
    month: &[(NaiveDate, bool)],
    today: NaiveDate,
) -> WeekTarget {
    let keys: Vec<NaiveDate> = month.iter().filter(|(_, w)| *w).map(|(d, _)| *d).collect();
    let share_by = |day: NaiveDate| {
        if keys.is_empty() {
            0.0
        } else {
            keys.iter().filter(|k| **k <= day).count() as f64 / keys.len() as f64
        }
    };
    let monthly_ms = goal_minutes as f64 * MINUTE_MS;
    let lacking = |share: f64| (monthly_ms * share - month_ms).max(0.0);
    let last = *week.last().expect("a week has seven days");
    WeekTarget {
        target_ms: week_ms + lacking(share_by(last)),
        by_today_ms: Some(week_ms + lacking(share_by(today))),
    }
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

/// The working days from today on, as the plan spreads a goal over them:
/// whether today is one and its own time, what the own times after today
/// add up to, and how many days after today have none.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ahead {
    pub today_working: bool,
    pub today_own_ms: Option<f64>,
    pub own_after_ms: f64,
    pub spread_after: u32,
}

/// `monthPlan`'s arithmetic with no own times. `month_ms` includes
/// `today_ms`; `days_left` counts the working days from today on, today
/// included when it is one.
pub fn plan(
    month_ms: f64,
    today_ms: f64,
    target_minutes: i64,
    days_left: u32,
    today_working: bool,
) -> GoalPlan {
    let ahead = Ahead {
        today_working,
        today_own_ms: None,
        own_after_ms: 0.0,
        spread_after: days_left - u32::from(today_working && days_left > 0),
    };
    plan_ahead(month_ms, today_ms, target_minutes, &ahead)
}

/// `monthPlan`'s arithmetic. `month_ms` includes `today_ms`. A day with an
/// own time asks for exactly that; what the goal still misses beyond the own
/// times ahead is spread over today and the other days after it.
pub fn plan_ahead(month_ms: f64, today_ms: f64, target_minutes: i64, ahead: &Ahead) -> GoalPlan {
    let target_ms = target_minutes as f64 * MINUTE_MS;
    let remaining_ms = (target_ms - month_ms).max(0.0);
    // Hours on a day off count for the month, but there is no share of
    // today's for them to come off.
    let today_working = ahead.today_working;
    let today_ms = if today_working { today_ms } else { 0.0 };
    let start_share_ms = match (today_working, ahead.today_own_ms) {
        (false, _) => 0.0,
        (true, Some(own)) => own,
        (true, None) => {
            (target_ms - month_ms + today_ms - ahead.own_after_ms).max(0.0)
                / f64::from(ahead.spread_after + 1)
        }
    };
    let today_left_ms = if today_working {
        (start_share_ms - today_ms).max(0.0)
    } else {
        0.0
    };
    let per_day_ms = if ahead.spread_after > 0 {
        (remaining_ms - today_left_ms - ahead.own_after_ms).max(0.0) / f64::from(ahead.spread_after)
    } else {
        today_left_ms
    };
    GoalPlan {
        target_ms,
        remaining_ms,
        reached: month_ms >= target_ms,
        today_share_ms: start_share_ms,
        today_left_ms,
        per_day_ms,
    }
}

/// The days from `today` on, out of `days` (`working_days`), with the own
/// times `own` gives some of them; one on a day off counts for nothing.
pub fn ahead_of(
    days: &[(NaiveDate, bool)],
    own: &HashMap<NaiveDate, f64>,
    today: NaiveDate,
) -> Ahead {
    let mut ahead = Ahead {
        today_working: false,
        today_own_ms: None,
        own_after_ms: 0.0,
        spread_after: 0,
    };
    for (day, _) in days.iter().filter(|(d, w)| *d >= today && *w) {
        let own_ms = own.get(day).copied();
        if *day == today {
            ahead.today_working = true;
            ahead.today_own_ms = own_ms;
        } else if let Some(ms) = own_ms {
            ahead.own_after_ms += ms;
        } else {
            ahead.spread_after += 1;
        }
    }
    ahead
}

/// Every day of `today`'s month (any day of it), each with whether it is a working day:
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

/// What the user changed about the days of a month: which are working days,
/// and the own time of some of them.
struct Changed {
    working: HashMap<String, bool>,
    own: HashMap<NaiveDate, f64>,
}

/// The days of `month` ("YYYY-MM") the user switched or gave an own time,
/// the newest row of a day counting as the app does.
async fn changed_days(pool: &PgPool, user: &str, month: &str) -> Result<Changed, sqlx::Error> {
    let rows = sqlx::query!(
        "SELECT DISTINCT ON (day) day, working, minutes FROM working_days
         WHERE user_id = $1 AND deleted_at IS NULL AND left(day, 7) = $2
         ORDER BY day, updated_at DESC, id DESC",
        user,
        month,
    )
    .fetch_all(pool)
    .await?;
    let mut changed = Changed {
        working: HashMap::new(),
        own: HashMap::new(),
    };
    for r in rows {
        let working = r.working != 0;
        if let (true, Some(minutes), Ok(day)) = (
            working,
            r.minutes,
            NaiveDate::parse_from_str(&r.day, "%Y-%m-%d"),
        ) {
            changed.own.insert(day, minutes as f64 * MINUTE_MS);
        }
        changed.working.insert(r.day, working);
    }
    Ok(changed)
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

/// A week target as an answer shows it: the target, what is left of it and
/// where the week should be by tonight, against `week_ms` tracked.
fn week_json(t: &WeekTarget, week_ms: f64) -> Value {
    let mut out = serde_json::Map::new();
    time(&mut out, "target", t.target_ms);
    time(&mut out, "left", (t.target_ms - week_ms).max(0.0));
    out.insert("reached".into(), json!(week_ms >= t.target_ms));
    match t.by_today_ms {
        Some(ms) => time(&mut out, "by_today", ms),
        None => {
            out.insert("by_today_minutes".into(), Value::Null);
            out.insert("by_today_hm".into(), Value::Null);
        }
    }
    Value::Object(out)
}

/// The first day of a month written `YYYY-MM`.
fn month_start(month: &str) -> Result<NaiveDate, OpError> {
    let shaped = month.len() == 7 && month.as_bytes()[4] == b'-';
    shaped
        .then(|| NaiveDate::parse_from_str(&format!("{month}-01"), "%Y-%m-%d").ok())
        .flatten()
        .ok_or_else(|| totals::refused("month must be written YYYY-MM, e.g. 2026-09."))
}

/// Groups goal rows client by client; the read returns them so.
fn by_client(rows: Vec<ClientGoalRow>) -> Vec<(String, String, Vec<ClientGoalRow>)> {
    let mut clients: Vec<(String, String, Vec<ClientGoalRow>)> = Vec::new();
    for row in rows {
        match clients.last_mut() {
            Some((id, _, goals)) if *id == row.client_id => goals.push(row),
            _ => clients.push((row.client_id.clone(), row.client.clone(), vec![row])),
        }
    }
    clients
}

/// How a month gone by ended for each goal: tracked against the target,
/// with no plan left to spread, as the app's month card shows a past month.
async fn past(
    pool: &PgPool,
    user: &str,
    args: &GoalProgressArgs,
    first: NaiveDate,
    client_id: Option<&str>,
    named: Option<reads::ClientRow>,
    now: DateTime<Utc>,
) -> Result<Value, OpError> {
    let tz = totals::timezone(&args.timezone)?;
    let month = first.format("%Y-%m").to_string();
    let days = working_days(first, &changed_days(pool, user, &month).await?.working);
    let last = days[days.len() - 1].0;
    let (from, to) = day_range(first, last, tz);
    let mut tracked: HashMap<String, i64> = HashMap::new();
    for e in totals::counted(pool, user, (&from, &to), None, None, now).await? {
        if let Some(cid) = e.client_id {
            *tracked.entry(cid).or_default() += e.credited_ms;
        }
    }
    let mut clients = by_client(reads::goals_by_client(pool, user, client_id).await?);
    if let (Some(c), true) = (named, clients.is_empty()) {
        clients.push((c.id, c.name, Vec::new()));
    }
    let clients: Vec<Value> = clients
        .into_iter()
        .map(|(id, name, goals)| {
            let month_ms = tracked.get(&id).copied().unwrap_or_default() as f64;
            let mut out = serde_json::Map::new();
            out.insert("client_id".into(), json!(id));
            out.insert("client".into(), json!(name));
            time(&mut out, "tracked", month_ms);
            let goals: Vec<Value> = goals
                .iter()
                .map(|g| {
                    let target_ms = g.minutes as f64 * MINUTE_MS;
                    let mut out = serde_json::Map::new();
                    out.insert("id".into(), json!(g.goal_id));
                    out.insert("label".into(), json!(g.label));
                    time(&mut out, "target", target_ms);
                    out.insert("reached".into(), json!(month_ms >= target_ms));
                    time(&mut out, "short_by", (target_ms - month_ms).max(0.0));
                    time(&mut out, "over_by", (month_ms - target_ms).max(0.0));
                    Value::Object(out)
                })
                .collect();
            out.insert("goals".into(), json!(goals));
            Value::Object(out)
        })
        .collect();
    Ok(json!({
        "month": month,
        "timezone": args.timezone,
        "working_days_in_month": days.iter().filter(|(_, w)| *w).count(),
        "clients": clients,
    }))
}

/// Each client's goals measured against this month in `args.timezone`, as
/// of `now`. Read-only.
pub async fn progress(
    pool: &PgPool,
    user: &str,
    args: &GoalProgressArgs,
    now: DateTime<Utc>,
) -> Result<Value, OpError> {
    let tz = totals::timezone(&args.timezone)?;
    let client_id = args.client_id.as_deref();
    let named = match client_id {
        Some(id) => Some(
            reads::client(pool, user, id)
                .await?
                .ok_or(OpError::NotFound("client"))?,
        ),
        None => None,
    };

    let today = now.with_timezone(&tz).date_naive();
    let this_month = today.format("%Y-%m").to_string();
    if let Some(asked) = args.month.as_deref().filter(|m| *m != this_month) {
        let first = month_start(asked)?;
        if first > today {
            return Err(totals::refused(
                "month must be this month or one gone by; a month ahead has nothing tracked.",
            ));
        }
        return past(pool, user, args, first, client_id, named, now).await;
    }
    let week_start = match args.week_start.as_deref().unwrap_or("monday") {
        "monday" => Weekday::Mon,
        "sunday" => Weekday::Sun,
        _ => return Err(totals::refused("week_start must be monday or sunday.")),
    };
    let month = this_month;
    let changed = changed_days(pool, user, &month).await?;
    let days = working_days(today, &changed.working);
    let ahead = ahead_of(&days, &changed.own, today);
    let today_working = ahead.today_working;
    let days_left = days.iter().filter(|(d, w)| *d >= today && *w).count() as u32;
    let total_days = days.iter().filter(|(_, w)| *w).count();

    // Each client's time this month, today's part of it, and this week's
    // (which may begin in the month before).
    let week = week_of(today, week_start);
    let (first, last) = (days[0].0, days[days.len() - 1].0);
    let (from, to) = day_range(first.min(week[0]), last.max(week[6]), tz);
    let entries = totals::counted(pool, user, (&from, &to), None, None, now).await?;
    let mut tracked: HashMap<String, (i64, i64, i64)> = HashMap::new();
    for e in entries {
        let Some(cid) = e.client_id else { continue };
        let sums = tracked.entry(cid).or_default();
        // An unreadable stamp still counts for the month, as it always has.
        let Some(day) = local_date(&e.start_time, tz) else {
            sums.0 += e.credited_ms;
            continue;
        };
        if (first..=last).contains(&day) {
            sums.0 += e.credited_ms;
        }
        if day == today {
            sums.1 += e.credited_ms;
        }
        if week.contains(&day) {
            sums.2 += e.credited_ms;
        }
    }

    let mut clients = by_client(reads::goals_by_client(pool, user, client_id).await?);
    if let (Some(c), true) = (named, clients.is_empty()) {
        clients.push((c.id, c.name, Vec::new()));
    }

    let clients: Vec<Value> = clients
        .into_iter()
        .map(|(id, name, goals)| {
            let (month_ms, today_ms, week_ms) = tracked.get(&id).copied().unwrap_or_default();
            let mut out = serde_json::Map::new();
            out.insert("client_id".into(), json!(id));
            out.insert("client".into(), json!(name));
            time(&mut out, "tracked_this_month", month_ms as f64);
            time(&mut out, "tracked_today", today_ms as f64);
            time(&mut out, "tracked_this_week", week_ms as f64);
            let goals: Vec<Value> = goals
                .iter()
                .map(|g| {
                    let p = plan_ahead(month_ms as f64, today_ms as f64, g.minutes, &ahead);
                    let mut out = goal_json(g, &p);
                    let catch_up = catch_up_week(
                        g.minutes,
                        week_ms as f64,
                        month_ms as f64,
                        &week,
                        &days,
                        today,
                    );
                    let even = even_week(g.minutes, &week, &days, today);
                    out["week"] = json!({
                        "catch_up": week_json(&catch_up, week_ms as f64),
                        "even": week_json(&even, week_ms as f64),
                    });
                    out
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
        "week": {"from": week[0].to_string(), "to": week[6].to_string()},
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

    // The cases of `monthPlan with own times` in src/utils/workGoal.test.ts.

    #[test]
    fn a_days_own_time_leaves_the_rest_to_the_other_days() {
        // 5 h set for one day ahead; 15 h over today and the 8 others
        let ahead = Ahead {
            today_working: true,
            today_own_ms: None,
            own_after_ms: 5.0 * H,
            spread_after: 8,
        };
        let p = plan_ahead(10.0 * H, 0.0, 1800, &ahead);
        close(p.today_share_ms, 15.0 * H / 9.0);
        close(p.per_day_ms, 15.0 * H / 9.0);
    }

    #[test]
    fn todays_own_time_is_todays_share() {
        let ahead = Ahead {
            today_working: true,
            today_own_ms: Some(4.0 * H),
            own_after_ms: 0.0,
            spread_after: 9,
        };
        let p = plan_ahead(10.0 * H, 1.0 * H, 1800, &ahead);
        close(p.today_share_ms, 4.0 * H);
        close(p.today_left_ms, 3.0 * H);
        close(p.per_day_ms, 17.0 * H / 9.0);
    }

    #[test]
    fn own_times_beyond_whats_missing_spare_the_other_days() {
        let ahead = Ahead {
            today_working: true,
            today_own_ms: None,
            own_after_ms: 24.0 * H,
            spread_after: 7,
        };
        let p = plan_ahead(10.0 * H, 0.0, 1800, &ahead);
        close(p.today_share_ms, 0.0);
        close(p.per_day_ms, 0.0);
    }

    #[test]
    fn the_days_ahead_split_into_own_times_and_spread_ones() {
        let today = NaiveDate::from_ymd_opt(2026, 7, 20).unwrap();
        let days = working_days(today, &HashMap::new());
        let own = HashMap::from([
            (NaiveDate::from_ymd_opt(2026, 7, 21).unwrap(), 5.0 * H),
            (NaiveDate::from_ymd_opt(2026, 7, 1).unwrap(), 1.0 * H), // past: not ahead
            (NaiveDate::from_ymd_opt(2026, 7, 25).unwrap(), 2.0 * H), // a Saturday off: none
        ]);
        let ahead = ahead_of(&days, &own, today);
        assert_eq!(
            ahead,
            Ahead {
                today_working: true,
                today_own_ms: None,
                own_after_ms: 5.0 * H,
                spread_after: 8
            }
        );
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

    // The cases of src/utils/weekCatchUp.test.ts: 100 h a month; Wed
    // 2026-09-16, the week Mon 14 – Sun 20. September has 22 working days,
    // 14 of them by the end of this week, 12 by the end of today.

    fn wed() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 9, 16).unwrap()
    }

    fn september(off: &[&str]) -> Vec<(NaiveDate, bool)> {
        let changed = off.iter().map(|d| (d.to_string(), false)).collect();
        working_days(wed(), &changed)
    }

    #[test]
    fn a_week_starts_on_the_users_first_day() {
        let monday = week_of(wed(), Weekday::Mon);
        assert_eq!(monday[0], NaiveDate::from_ymd_opt(2026, 9, 14).unwrap());
        assert_eq!(monday[6], NaiveDate::from_ymd_opt(2026, 9, 20).unwrap());
        let sunday = week_of(wed(), Weekday::Sun);
        assert_eq!(sunday[0], NaiveDate::from_ymd_opt(2026, 9, 13).unwrap());
        // a Sunday is the first day of its own Sunday week
        let sun = NaiveDate::from_ymd_opt(2026, 9, 20).unwrap();
        assert_eq!(week_of(sun, Weekday::Sun)[0], sun);
        assert_eq!(week_of(sun, Weekday::Mon)[6], sun);
    }

    #[test]
    fn the_catch_up_week_brings_the_month_back_on_pace_by_its_end() {
        let (week, month) = (week_of(wed(), Weekday::Mon), september(&[]));
        let idle = catch_up_week(6000, 0.0, 0.0, &week, &month, wed());
        close(idle.target_ms, 100.0 * H * 14.0 / 22.0);
        close(idle.by_today_ms.unwrap(), 100.0 * H * 12.0 / 22.0);
        // 40 h in earlier weeks, 5 h this Monday
        let some = catch_up_week(6000, 5.0 * H, 45.0 * H, &week, &month, wed());
        close(some.target_ms, 100.0 * H * 14.0 / 22.0 - 40.0 * H);
        // holds still while you work this week
        let worked = catch_up_week(6000, 2.0 * H, 2.0 * H, &week, &month, wed());
        close(worked.target_ms, idle.target_ms);
        // on pace: nothing more than what the week has
        let ahead = catch_up_week(6000, 4.0 * H, 100.0 * H, &week, &month, wed());
        close(ahead.target_ms, 4.0 * H);
    }

    #[test]
    fn a_day_switched_off_leaves_the_pace() {
        let (week, month) = (week_of(wed(), Weekday::Mon), september(&["2026-09-18"]));
        let t = catch_up_week(6000, 0.0, 0.0, &week, &month, wed());
        close(t.target_ms, 100.0 * H * 13.0 / 21.0);
        let even = even_week(6000, &week, &month, wed());
        close(even.by_today_ms.unwrap(), even.target_ms * 3.0 / 4.0);
    }

    #[test]
    fn a_week_past_the_months_end_owes_the_whole_month() {
        let last = NaiveDate::from_ymd_opt(2026, 9, 30).unwrap();
        let (week, month) = (week_of(last, Weekday::Mon), september(&[]));
        let t = catch_up_week(6000, 0.0, 90.0 * H, &week, &month, last);
        close(t.target_ms, 10.0 * H);
        // October's days of that week count Monday to Friday: 3 of 5 gone
        let even = even_week(6000, &week, &month, last);
        close(even.by_today_ms.unwrap(), even.target_ms * 3.0 / 5.0);
    }

    #[test]
    fn the_even_week_is_the_month_over_its_weeks() {
        let (week, month) = (week_of(wed(), Weekday::Mon), september(&[]));
        let t = even_week(6000, &week, &month, wed());
        close(t.target_ms, 6000.0 / (52.0 / 12.0) * 60_000.0);
        close(t.by_today_ms.unwrap(), t.target_ms * 3.0 / 5.0);
        // a week with no working day has no "by today"
        let all_off: Vec<(NaiveDate, bool)> = month.iter().map(|(d, _)| (*d, false)).collect();
        assert_eq!(even_week(6000, &week, &all_off, wed()).by_today_ms, None);
    }

    #[test]
    fn a_month_is_written_yyyy_mm() {
        assert_eq!(
            month_start("2026-09").unwrap(),
            NaiveDate::from_ymd_opt(2026, 9, 1).unwrap()
        );
        assert!(month_start("2026-9").is_err());
        assert!(month_start("2026-13").is_err());
        assert!(month_start("September").is_err());
    }
}
