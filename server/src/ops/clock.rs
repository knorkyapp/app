//! Time, ids and the 1/N credit rule, written exactly as the apps write
//! them. Every timestamp, id, credit and date range the MCP tools produce
//! goes through here.

use chrono::{
    DateTime, Duration, NaiveDate, NaiveDateTime, SecondsFormat, SubsecRound, TimeZone, Utc,
};
use chrono_tz::Tz;

/// One minute in milliseconds.
const MINUTE_MS: i64 = 60_000;

/// The longest a zone's clock has ever jumped forward is a day (Samoa,
/// 2011); a local midnight inside a gap finds its first real minute within it.
const LONGEST_GAP_MINUTES: i64 = 24 * 60;

/// A UTC instant as the apps write it: `YYYY-MM-DDTHH:MM:SS.mmmZ`.
pub fn iso(t: DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// The current instant to the millisecond, as stored: computing with the
/// very instant that is written keeps a later bank from counting the
/// truncated sub-millisecond twice.
pub fn now() -> DateTime<Utc> {
    Utc::now().trunc_subsecs(3)
}

/// An RFC 3339 timestamp, with any offset, as a UTC instant.
pub fn parse(s: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(s)
        .ok()
        .map(|t| t.with_timezone(&Utc))
}

/// A fresh row id: a lowercase hyphenated UUID v4, like the apps make.
pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// How fast each of `n` running timers earns time: they share the wall
/// clock equally. Mirrors `speedFor` in `src/utils/parallelTiming.ts`.
pub fn speed_for(n: usize) -> f64 {
    if n <= 1 {
        1.0
    } else {
        1.0 / n as f64
    }
}

/// A running entry's credited time as of `now`: what is banked plus the
/// time since the last heartbeat (or the start, if never banked) at the
/// speed `n` running timers share, rounded to the nearest millisecond.
/// A stamp ahead of `now` adds nothing, and an unreadable one counts from
/// `now`, as `segmentFor`/`liveCreditedMs` in the app do.
pub fn credited_ms(
    duration_ms: i64,
    heartbeat_at: Option<&str>,
    start_time: &str,
    now: DateTime<Utc>,
    n: usize,
) -> i64 {
    let since = parse(heartbeat_at.unwrap_or(start_time)).unwrap_or(now);
    let elapsed = (now - since).num_milliseconds().max(0) as f64;
    duration_ms + (elapsed * speed_for(n)).round() as i64
}

/// Milliseconds as whole minutes, rounded to the nearest (half up).
pub fn minutes(ms: i64) -> i64 {
    (ms + MINUTE_MS / 2).div_euclid(MINUTE_MS)
}

/// Milliseconds as `H:MM`, rounded to the nearest minute: `"1:05"`.
pub fn hm(ms: i64) -> String {
    let m = minutes(ms);
    let sign = if m < 0 { "-" } else { "" };
    let m = m.abs();
    format!("{sign}{}:{:02}", m / 60, m % 60)
}

/// The UTC bounds `[from 00:00, to + 1 day 00:00)` of local days in `tz`,
/// as the apps write timestamps, so a query catches exactly those days.
pub fn day_range(from: NaiveDate, to: NaiveDate, tz: Tz) -> (String, String) {
    let end = to.succ_opt().unwrap_or(to);
    (iso(start_of_day(from, tz)), iso(start_of_day(end, tz)))
}

/// The instant a local day begins: its midnight (the earlier one if the
/// clock goes back over it), or, when the clock jumps over midnight, the
/// first instant that exists on that day.
fn start_of_day(date: NaiveDate, tz: Tz) -> DateTime<Utc> {
    let midnight = date.and_time(chrono::NaiveTime::MIN);
    (0..=LONGEST_GAP_MINUTES)
        .find_map(|m| first_real(midnight + Duration::minutes(m), tz))
        .unwrap_or_else(|| midnight.and_utc())
}

fn first_real(local: NaiveDateTime, tz: Tz) -> Option<DateTime<Utc>> {
    let found = tz.from_local_datetime(&local);
    found
        .earliest()
        .or_else(|| found.latest())
        .map(|t| t.with_timezone(&Utc))
}

/// A moment the user named: RFC 3339 with an offset (`2026-10-10T09:00:00Z`,
/// `…+02:00`), or a local wall-clock time in `tz` without one
/// (`2026-10-10T09:00`, seconds optional, a space for the `T` too). A local
/// time the clock skips (spring forward) is none; one it repeats (fall
/// back) is the earlier.
pub fn parse_local(s: &str, tz: Tz) -> Option<DateTime<Utc>> {
    let s = s.trim();
    if let Some(t) = parse(s) {
        return Some(t);
    }
    let local = [
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
    ]
    .iter()
    .find_map(|f| NaiveDateTime::parse_from_str(s, f).ok())?;
    tz.from_local_datetime(&local)
        .earliest()
        .map(|t| t.with_timezone(&Utc))
}

/// The local day in `tz` an instant falls on, e.g. the day an entry started.
pub fn local_date(iso: &str, tz: Tz) -> Option<NaiveDate> {
    parse(iso).map(|t| t.with_timezone(&tz).date_naive())
}

/// An instant shown in the user's zone: RFC 3339 with its offset, to the
/// second (`2026-10-10T11:05:07+02:00`). An unreadable stamp is returned
/// as stored rather than hidden.
pub fn in_zone(iso: &str, tz: Tz) -> String {
    match parse(iso) {
        Some(t) => t
            .with_timezone(&tz)
            .to_rfc3339_opts(SecondsFormat::Secs, false),
        None => iso.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{NaiveDate, TimeZone};

    fn at(s: &str) -> DateTime<Utc> {
        parse(s).unwrap()
    }

    fn zone(name: &str) -> Tz {
        name.parse().unwrap()
    }

    fn date(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    #[test]
    fn timestamps_look_exactly_like_the_apps() {
        let t = Utc.with_ymd_and_hms(2026, 10, 10, 9, 5, 7).unwrap()
            + chrono::Duration::milliseconds(42);
        assert_eq!(iso(t), "2026-10-10T09:05:07.042Z");
        // whole seconds still carry three digits of milliseconds
        let whole = Utc.with_ymd_and_hms(2026, 1, 2, 3, 4, 5).unwrap();
        assert_eq!(iso(whole), "2026-01-02T03:04:05.000Z");
    }

    #[test]
    fn parsing_accepts_offsets_and_refuses_garbage() {
        assert_eq!(
            iso(at("2026-10-10T11:05:07.042+02:00")),
            "2026-10-10T09:05:07.042Z"
        );
        assert_eq!(parse("yesterday"), None);
        assert_eq!(parse(""), None);
    }

    #[test]
    fn now_is_exactly_what_is_written() {
        let t = now();
        assert_eq!(parse(&iso(t)), Some(t));
    }

    #[test]
    fn ids_are_lowercase_uuid_v4() {
        let id = new_id();
        assert_eq!(id.len(), 36);
        assert_eq!(id, id.to_lowercase());
        assert_eq!(&id[14..15], "4");
        assert_ne!(id, new_id());
    }

    #[test]
    fn one_or_no_timer_runs_at_full_speed_and_n_share_equally() {
        assert_eq!(speed_for(0), 1.0);
        assert_eq!(speed_for(1), 1.0);
        assert_eq!(speed_for(3), 1.0 / 3.0);
    }

    #[test]
    fn credit_adds_the_time_since_the_last_heartbeat_at_the_shared_speed() {
        let now = at("2026-10-10T10:01:00.000Z");
        // banked 30 s, last beat 60 s ago, two timers running: 30 + 60/2
        assert_eq!(
            credited_ms(
                30_000,
                Some("2026-10-10T10:00:00.000Z"),
                "2026-10-10T09:00:00.000Z",
                now,
                2
            ),
            60_000
        );
        // never banked: counts from the start
        assert_eq!(
            credited_ms(0, None, "2026-10-10T10:00:00.000Z", now, 1),
            60_000
        );
        // a heartbeat in the future never subtracts
        assert_eq!(
            credited_ms(
                5_000,
                Some("2026-10-10T10:02:00.000Z"),
                "2026-10-10T09:00:00.000Z",
                now,
                1
            ),
            5_000
        );
    }

    #[test]
    fn credit_rounds_to_the_nearest_millisecond() {
        let now = at("2026-10-10T10:00:00.002Z");
        // 2 ms over three timers is 0.667 ms: rounds up to 1
        assert_eq!(credited_ms(0, None, "2026-10-10T10:00:00.000Z", now, 3), 1);
        // 1 ms over three timers is 0.333 ms: rounds down to 0
        let now = at("2026-10-10T10:00:00.001Z");
        assert_eq!(credited_ms(0, None, "2026-10-10T10:00:00.000Z", now, 3), 0);
    }

    #[test]
    fn an_unreadable_stamp_adds_nothing() {
        let now = at("2026-10-10T10:01:00.000Z");
        assert_eq!(
            credited_ms(7_000, Some("garbage"), "garbage", now, 1),
            7_000
        );
    }

    #[test]
    fn hours_and_minutes() {
        assert_eq!(hm(0), "0:00");
        assert_eq!(hm(65 * 60_000), "1:05");
        assert_eq!(hm(750 * 60_000), "12:30");
        assert_eq!(hm(59_999), "0:01"); // rounded to the nearest minute
        assert_eq!(hm(29_999), "0:00");
        assert_eq!(minutes(89_999), 1);
        assert_eq!(minutes(90_000), 2);
    }

    #[test]
    fn a_day_range_uses_the_zones_real_midnights_across_dst() {
        let tz = zone("Europe/Berlin");
        let d = date(2026, 10, 25); // clocks go back: 25 hours
        assert_eq!(
            day_range(d, d, tz),
            (
                "2026-10-24T22:00:00.000Z".to_string(),
                "2026-10-25T23:00:00.000Z".to_string()
            )
        );
    }

    #[test]
    fn a_day_range_spans_several_days() {
        let tz = zone("UTC");
        assert_eq!(
            day_range(date(2026, 10, 1), date(2026, 10, 7), tz),
            (
                "2026-10-01T00:00:00.000Z".to_string(),
                "2026-10-08T00:00:00.000Z".to_string()
            )
        );
    }

    #[test]
    fn a_midnight_that_never_happens_starts_the_day_at_its_first_real_instant() {
        // Chile springs forward at midnight: on 2026-09-06 the clock jumps
        // from 23:59:59 (-04) straight to 01:00 (-03), so the day starts at
        // 01:00 local = 04:00 UTC. The day before ends at that same instant.
        let tz = zone("America/Santiago");
        let d = date(2026, 9, 6);
        let midnight = d.and_time(chrono::NaiveTime::MIN);
        assert!(
            tz.from_local_datetime(&midnight).earliest().is_none(),
            "this midnight must fall in the gap for the test to mean anything"
        );
        assert_eq!(day_range(d, d, tz).0, "2026-09-06T04:00:00.000Z");
        let before = date(2026, 9, 5);
        assert_eq!(day_range(before, before, tz).1, "2026-09-06T04:00:00.000Z");
    }

    #[test]
    fn a_named_moment_is_an_offset_time_or_a_local_one_in_the_zone() {
        let tz = zone("Europe/Berlin");
        let want = Some(at("2026-10-10T07:00:00Z"));
        assert_eq!(parse_local("2026-10-10T09:00", tz), want);
        assert_eq!(parse_local("2026-10-10 09:00:00", tz), want);
        assert_eq!(parse_local(" 2026-10-10T07:00:00.000Z ", tz), want);
        assert_eq!(parse_local("2026-10-10T10:00:00+03:00", tz), want);
        assert_eq!(parse_local("10 am", tz), None);
        // 02:30 does not happen on 2026-03-29 in Berlin
        assert_eq!(parse_local("2026-03-29T02:30", tz), None);
        // 02:30 happens twice on 2026-10-25: the first, still +02:00
        assert_eq!(
            parse_local("2026-10-25T02:30", tz),
            Some(at("2026-10-25T00:30:00Z"))
        );
    }

    #[test]
    fn an_entry_belongs_to_the_local_day_it_started() {
        let tz = zone("Europe/Berlin");
        assert_eq!(
            local_date("2026-10-09T22:30:00.000Z", tz),
            NaiveDate::from_ymd_opt(2026, 10, 10)
        );
        assert_eq!(local_date("garbage", tz), None);
    }

    #[test]
    fn a_time_shown_in_the_users_zone_carries_its_offset() {
        let tz = zone("Europe/Berlin");
        assert_eq!(
            in_zone("2026-10-10T09:05:07.042Z", tz),
            "2026-10-10T11:05:07+02:00"
        );
        assert_eq!(
            in_zone("2026-12-10T09:05:07.042Z", tz),
            "2026-12-10T10:05:07+01:00"
        );
        // an unreadable stamp is shown as it is stored
        assert_eq!(in_zone("garbage", tz), "garbage");
    }
}
