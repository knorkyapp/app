//! The MCP prompts: the routines people ask for every day, one slash
//! command away in clients that show prompts (`/standup`, `/end-of-day`,
//! `/month-close`). Each only tells the AI which tools to chain, with the
//! dates already worked out in the user's zone; no prompt reads data itself.

use chrono::{Datelike, Duration, Months, NaiveDate, Weekday};
use chrono_tz::Tz;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{PromptMessage, Role};
use rmcp::{prompt, prompt_router, ErrorData as McpError};

use super::server::Tools;
use crate::ops::clock;

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct RoutineArgs {
    /// The user's IANA time zone, e.g. Europe/Berlin.
    pub timezone: String,
    /// Only this client (an id from list_clients); default all of them.
    pub client_id: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct MonthCloseArgs {
    /// The user's IANA time zone, e.g. Europe/Berlin.
    pub timezone: String,
    /// The month to close, as YYYY-MM; default the month before this one.
    pub month: Option<String>,
    /// Only this client (an id from list_clients); default all of them.
    pub client_id: Option<String>,
}

/// The working day before `today`: Friday after a weekend.
pub fn last_working_day(today: NaiveDate) -> NaiveDate {
    let mut day = today - Duration::days(1);
    while matches!(day.weekday(), Weekday::Sat | Weekday::Sun) {
        day -= Duration::days(1);
    }
    day
}

/// `, "client_id": "…"` for a tool call's arguments, or nothing.
fn client_arg(client_id: Option<&str>) -> String {
    client_id.map_or(String::new(), |id| {
        format!(", \"client_id\": {}", serde_json::Value::from(id))
    })
}

fn zone(name: &str) -> Result<Tz, McpError> {
    name.parse().map_err(|_| {
        McpError::invalid_params(
            "timezone must be an IANA time zone such as Europe/Berlin.",
            None,
        )
    })
}

pub fn standup_text(today: NaiveDate, timezone: &str, client_id: Option<&str>) -> String {
    let tz = serde_json::Value::from(timezone);
    let client = client_arg(client_id);
    let yesterday = last_working_day(today);
    format!(
        "Write my stand-up note for today, {today} ({timezone}).\n\
         \n\
         1. Call get_day_log with {{\"from_date\": \"{yesterday}\", \"timezone\": {tz}{client}}} \
         for what I did on my last working day. If that day has nothing and get_goal_progress \
         below says it was a day off, look one working day further back.\n\
         2. Call get_running_timers for what I am on right now.\n\
         3. Call get_goal_progress with {{\"timezone\": {tz}{client}}} for what today asks of \
         each goal (today_left).\n\
         \n\
         Then write a short stand-up: \"Yesterday\" as a few bullets grouped by task, using the \
         entries' notes, with the time spent; \"Today\" from what runs now and what is left for \
         today per goal. Plain text, no tables, ready to paste into a chat."
    )
}

pub fn end_of_day_text(today: NaiveDate, timezone: &str, client_id: Option<&str>) -> String {
    let tz = serde_json::Value::from(timezone);
    let client = client_arg(client_id);
    format!(
        "Help me close my working day, {today} ({timezone}).\n\
         \n\
         1. Call get_running_timers. If anything runs, tell me what and for how long, and ask \
         whether to stop it and with which note (stop_timer with a note, or stop_all_timers). \
         Stop nothing before I answer.\n\
         2. Call get_day_log with {{\"from_date\": \"{today}\", \"timezone\": {tz}{client}}} and \
         show today's entries with their notes and the day's total. Point out entries without a \
         note and gaps or overlaps that look like a forgotten timer; offer to fix them with \
         add_time_entry or update_time_entry.\n\
         3. Call get_goal_progress with {{\"timezone\": {tz}{client}}} and say, per goal, whether \
         today's share is done and what each working day after today still owes this month.\n\
         \n\
         Keep it short."
    )
}

pub fn month_close_text(month: NaiveDate, timezone: &str, client_id: Option<&str>) -> String {
    let tz = serde_json::Value::from(timezone);
    let client = client_arg(client_id);
    let key = month.format("%Y-%m");
    let last = (month + Months::new(1)) - Duration::days(1);
    format!(
        "Help me close {key} ({timezone}).\n\
         \n\
         1. Call get_goal_progress with {{\"timezone\": {tz}, \"month\": \"{key}\"{client}}}: \
         which goals were reached, and by how much each fell short or went over.\n\
         2. Call get_time_totals with {{\"from_date\": \"{month}\", \"to_date\": \"{last}\", \
         \"timezone\": {tz}, \"group_by\": \"client\"}} for the month's time per client, and \
         again grouped by project for the bigger clients.\n\
         3. Call get_earnings with {{\"from_month\": \"{key}\", \"timezone\": {tz}{client}}}: \
         what each client's month comes to, and whether it was exported as an invoice. Name \
         every client whose month is not invoiced yet, and every one whose tracked amount no \
         longer matches the export.\n\
         \n\
         Summarise per client: time, amount, invoiced or not, goals. End with the open to-dos \
         (invoices to send, time to correct)."
    )
}

#[prompt_router(vis = "pub")]
impl Tools {
    #[prompt(
        name = "standup",
        description = "A stand-up note: what I did on my last working day, what runs now, and what today asks of my goals."
    )]
    async fn standup(
        &self,
        Parameters(args): Parameters<RoutineArgs>,
    ) -> Result<Vec<PromptMessage>, McpError> {
        let today = clock::now()
            .with_timezone(&zone(&args.timezone)?)
            .date_naive();
        let text = standup_text(today, &args.timezone, args.client_id.as_deref());
        Ok(vec![PromptMessage::new_text(Role::User, text)])
    }

    #[prompt(
        name = "end-of-day",
        description = "Close the working day: stop what runs (with a note), review today's entries, and see what is left per goal."
    )]
    async fn end_of_day(
        &self,
        Parameters(args): Parameters<RoutineArgs>,
    ) -> Result<Vec<PromptMessage>, McpError> {
        let today = clock::now()
            .with_timezone(&zone(&args.timezone)?)
            .date_naive();
        let text = end_of_day_text(today, &args.timezone, args.client_id.as_deref());
        Ok(vec![PromptMessage::new_text(Role::User, text)])
    }

    #[prompt(
        name = "month-close",
        description = "Close a month (default the last one): goals reached or missed, time per client, and what is not invoiced yet."
    )]
    async fn month_close(
        &self,
        Parameters(args): Parameters<MonthCloseArgs>,
    ) -> Result<Vec<PromptMessage>, McpError> {
        let today = clock::now()
            .with_timezone(&zone(&args.timezone)?)
            .date_naive();
        let this_month = today.with_day(1).expect("every month has a first day");
        let month = match args.month.as_deref() {
            Some(m) => NaiveDate::parse_from_str(&format!("{m}-01"), "%Y-%m-%d")
                .ok()
                .filter(|_| m.len() == 7)
                .ok_or_else(|| {
                    McpError::invalid_params("month must be written YYYY-MM, e.g. 2026-09.", None)
                })?,
            None => this_month - Months::new(1),
        };
        let text = month_close_text(month, &args.timezone, args.client_id.as_deref());
        Ok(vec![PromptMessage::new_text(Role::User, text)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn date(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    #[test]
    fn the_last_working_day_skips_the_weekend() {
        assert_eq!(last_working_day(date(2026, 10, 19)), date(2026, 10, 16)); // Mon -> Fri
        assert_eq!(last_working_day(date(2026, 10, 21)), date(2026, 10, 20)); // Wed -> Tue
        assert_eq!(last_working_day(date(2026, 10, 18)), date(2026, 10, 16)); // Sun -> Fri
    }

    #[test]
    fn the_standup_asks_for_the_last_working_days_log_in_the_users_zone() {
        let text = standup_text(date(2026, 10, 19), "Europe/Berlin", Some("c-1"));
        assert!(text.contains(
            r#"get_day_log with {"from_date": "2026-10-16", "timezone": "Europe/Berlin", "client_id": "c-1"}"#
        ));
        assert!(text.contains("get_running_timers"));
        assert!(!standup_text(date(2026, 10, 19), "UTC", None).contains("client_id"));
    }

    #[test]
    fn the_month_close_spans_the_whole_month() {
        let text = month_close_text(date(2026, 9, 1), "UTC", None);
        assert!(text.contains(r#""from_date": "2026-09-01", "to_date": "2026-09-30""#));
        assert!(text.contains(r#"get_earnings with {"from_month": "2026-09""#));
        assert!(text.contains(r#""month": "2026-09""#));
    }

    #[test]
    fn a_client_id_is_quoted_as_json() {
        assert_eq!(client_arg(Some("a\"b")), r#", "client_id": "a\"b""#);
    }
}
