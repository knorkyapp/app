//! `get_earnings`: what each client's months come to in money, and whether
//! they were invoiced. The amounts are the app's month report
//! (`buildMonthReport` in `src/utils/monthReport.ts`), which `/report/[month]`
//! shows and the invoice export bills, so the AI and the invoice agree:
//!
//! - finished entries only, in the local month they started;
//! - only tasks of a live project that has a live client, in a live
//!   workspace (`ancestryResolves`);
//! - each task's rate: its own, else its project's, client's, workspace's,
//!   else 0 (`effectiveRateCents`); the client's currency;
//! - money per task from its month total, its time rounded to 1/100 h
//!   first (`computeEarnedCents`); the client's amount is the sum of its
//!   tasks' amounts, so the column adds up.
//!
//! The month report bills every task; the answer also says what of it is
//! on tasks marked non-billable, so the AI can tell the two apart.

use std::collections::BTreeMap;

use chrono::{DateTime, Datelike, Months, NaiveDate, Utc};
use chrono_tz::Tz;
use serde_json::{json, Value};
use sqlx::PgPool;

use super::clock::{day_range, hm, local_date, minutes};
use super::error::OpError;
use super::reads;
use super::totals::{refused, timezone};

/// The longest range of months one answer covers.
const MAX_MONTHS: u32 = 24;

const HOUR_MS: f64 = 3_600_000.0;

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct EarningsArgs {
    /// The first month, as YYYY-MM; default this month.
    pub from_month: Option<String>,
    /// The last month, inclusive, as YYYY-MM; default from_month. At most 24 months.
    pub to_month: Option<String>,
    /// The user's IANA time zone, e.g. Europe/Berlin.
    pub timezone: String,
    /// Only this client (an id from list_clients).
    pub client_id: Option<String>,
}

/// One finished entry with what billing it needs.
#[derive(Debug, Clone)]
pub struct Billed {
    pub task_id: String,
    pub task: String,
    pub project: String,
    pub client_id: String,
    pub client: String,
    pub currency: String,
    pub tax_type: String,
    pub tax_rate_percentage: f64,
    pub identifier: Option<String>,
    pub billable: bool,
    pub rate_cents: i64,
    pub start_time: String,
    pub duration_ms: i64,
}

/// One task's month.
#[derive(Debug, Clone, PartialEq)]
pub struct TaskMonth {
    pub task_id: String,
    pub task: String,
    pub project: String,
    pub identifier: Option<String>,
    pub billable: bool,
    pub rate_cents: i64,
    pub ms: i64,
    pub earned_cents: i64,
    /// The task's earliest start in the month: the order the report lists.
    pub first_start: String,
}

/// One client's month, as the month report's table for it.
#[derive(Debug, Clone, PartialEq)]
pub struct ClientMonth {
    pub month: String,
    pub client_id: String,
    pub client: String,
    pub currency: String,
    pub tax_type: String,
    pub tax_rate_percentage: f64,
    pub ms: i64,
    pub earned_cents: i64,
    pub tasks: Vec<TaskMonth>,
}

/// Tracked time as billable hours, rounded to 1/100 h (`billableHours`).
pub fn billable_hours(ms: i64) -> f64 {
    (ms as f64 / HOUR_MS * 100.0).round() / 100.0
}

/// Money for a task's time at a rate, rounded half up to a cent, as the app
/// and its invoices do (`centsForHours`). In whole hundredths of an hour, so an
/// exact half cent stays exact: 0.29 h at 65.50 is 19.00, where the float
/// product 18.994999… gave 18.99.
pub fn earned_cents(ms: i64, rate_cents: i64) -> i64 {
    let hundredths = (ms as f64 / HOUR_MS * 100.0).round() as i64;
    (hundredths * rate_cents + 50).div_euclid(100)
}

/// The month report of each month the entries fall in, in `tz`: per month,
/// clients by time worked (most first), each with its tasks first-started
/// first. An entry whose start cannot be read is left out.
pub fn build(entries: &[Billed], tz: Tz) -> BTreeMap<String, Vec<ClientMonth>> {
    let mut months: BTreeMap<String, BTreeMap<String, ClientMonth>> = BTreeMap::new();
    for e in entries {
        let Some(day) = local_date(&e.start_time, tz) else {
            continue;
        };
        let month = day.format("%Y-%m").to_string();
        let client = months
            .entry(month.clone())
            .or_default()
            .entry(e.client_id.clone())
            .or_insert_with(|| ClientMonth {
                month,
                client_id: e.client_id.clone(),
                client: e.client.clone(),
                currency: e.currency.clone(),
                tax_type: e.tax_type.clone(),
                tax_rate_percentage: e.tax_rate_percentage,
                ms: 0,
                earned_cents: 0,
                tasks: Vec::new(),
            });
        client.ms += e.duration_ms;
        match client.tasks.iter_mut().find(|t| t.task_id == e.task_id) {
            Some(t) => {
                t.ms += e.duration_ms;
                if e.start_time < t.first_start {
                    t.first_start = e.start_time.clone();
                }
            }
            None => client.tasks.push(TaskMonth {
                task_id: e.task_id.clone(),
                task: e.task.clone(),
                project: e.project.clone(),
                identifier: e.identifier.clone(),
                billable: e.billable,
                rate_cents: e.rate_cents,
                ms: e.duration_ms,
                earned_cents: 0,
                first_start: e.start_time.clone(),
            }),
        }
    }
    months
        .into_iter()
        .map(|(month, clients)| {
            let mut clients: Vec<ClientMonth> = clients
                .into_values()
                .map(|mut c| {
                    c.tasks.sort_by(|a, b| a.first_start.cmp(&b.first_start));
                    for t in &mut c.tasks {
                        t.earned_cents = earned_cents(t.ms, t.rate_cents);
                    }
                    c.earned_cents = c.tasks.iter().map(|t| t.earned_cents).sum();
                    c
                })
                .collect();
            // stable: equal totals keep the client order they were found in
            clients.sort_by_key(|c| std::cmp::Reverse(c.ms));
            (month, clients)
        })
        .collect()
}

/// `(net, tax, gross)` cents of `amount_cents` billed under `tax_type`: the
/// rate is net for "net", gross for "gross", and taxless for "vatfree", as
/// the invoice export prices each line. Worked out on the total, so an
/// invoice that rounds per line may differ by a cent.
pub fn net_and_gross(amount_cents: i64, tax_type: &str, rate_percentage: f64) -> (i64, i64, i64) {
    let factor = 1.0 + rate_percentage / 100.0;
    match tax_type {
        "gross" => {
            let net = (amount_cents as f64 / factor).round() as i64;
            (net, amount_cents - net, amount_cents)
        }
        "vatfree" => (amount_cents, 0, amount_cents),
        _ => {
            let gross = (amount_cents as f64 * factor).round() as i64;
            (amount_cents, gross - amount_cents, gross)
        }
    }
}

/// The first day of a month written `YYYY-MM`, or a sentence naming `field`.
pub fn month_start(field: &str, s: &str) -> Result<NaiveDate, OpError> {
    let shaped = s.len() == 7 && s.as_bytes()[4] == b'-';
    shaped
        .then(|| NaiveDate::parse_from_str(&format!("{s}-01"), "%Y-%m-%d").ok())
        .flatten()
        .ok_or_else(|| OpError::Refused(format!("{field} must be written YYYY-MM, e.g. 2026-09.")))
}

/// Every finished entry the month report bills between `from` and `to`.
async fn billed(
    pool: &PgPool,
    user: &str,
    (from, to): (&str, &str),
    client_id: Option<&str>,
) -> Result<Vec<Billed>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"SELECT e.task_id, t.title AS task, p.name AS project, c.id AS client_id,
                  c.name AS client, c.currency, c.tax_type, c.tax_rate_percentage,
                  t.billable, e.start_time, e.duration_ms,
                  COALESCE(t.hourly_rate_cents, p.hourly_rate_cents, c.hourly_rate_cents,
                           w.hourly_rate_cents, 0) AS "rate_cents!",
                  (SELECT l.identifier FROM task_links l
                   WHERE l.user_id = $1 AND l.task_id = t.id
                   ORDER BY l.linked_at, l.id LIMIT 1) AS identifier
           FROM time_entries e
           JOIN tasks t ON t.id = e.task_id AND t.user_id = $1 AND t.deleted_at IS NULL
           JOIN projects p ON p.id = t.project_id AND p.user_id = $1 AND p.deleted_at IS NULL
           JOIN clients c ON c.id = p.client_id AND c.user_id = $1 AND c.deleted_at IS NULL
           JOIN workspaces w ON w.id = p.workspace_id AND w.user_id = $1 AND w.deleted_at IS NULL
           WHERE e.user_id = $1 AND e.deleted_at IS NULL AND e.end_time IS NOT NULL
             AND e.start_time COLLATE "C" >= $2 AND e.start_time COLLATE "C" < $3
             AND ($4::text IS NULL OR c.id = $4)"#,
        user,
        from,
        to,
        client_id,
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| Billed {
            task_id: r.task_id,
            task: r.task,
            project: r.project,
            client_id: r.client_id,
            client: r.client,
            currency: r.currency,
            tax_type: r.tax_type,
            tax_rate_percentage: r.tax_rate_percentage,
            identifier: r.identifier,
            billable: r.billable != 0,
            rate_cents: r.rate_cents,
            start_time: r.start_time,
            duration_ms: r.duration_ms,
        })
        .collect())
}

/// One client's report for the month starting on `month`, in `tz`; `None`
/// when no finished time falls in it.
pub async fn client_month(
    pool: &PgPool,
    user: &str,
    client_id: &str,
    month: NaiveDate,
    tz: Tz,
) -> Result<Option<ClientMonth>, sqlx::Error> {
    let last = (month + Months::new(1))
        .pred_opt()
        .expect("a month has a last day");
    let (start, end) = day_range(month, last, tz);
    let entries = billed(pool, user, (&start, &end), Some(client_id)).await?;
    let key = month.format("%Y-%m").to_string();
    Ok(build(&entries, tz)
        .remove(&key)
        .and_then(|mut clients| clients.pop()))
}

/// `ms` as whole minutes, `h:mm` and the decimal hours an invoice bills.
fn time(out: &mut serde_json::Map<String, Value>, name: &str, ms: i64) {
    out.insert(format!("{name}_minutes"), json!(minutes(ms)));
    out.insert(format!("{name}_hm"), json!(hm(ms)));
    out.insert(format!("{name}_hours"), json!(billable_hours(ms)));
}

fn client_json(c: &ClientMonth, exports: &[Value]) -> Value {
    let non_billable_ms: i64 = c.tasks.iter().filter(|t| !t.billable).map(|t| t.ms).sum();
    let non_billable_cents: i64 = c
        .tasks
        .iter()
        .filter(|t| !t.billable)
        .map(|t| t.earned_cents)
        .sum();
    let (net, tax, gross) = net_and_gross(c.earned_cents, &c.tax_type, c.tax_rate_percentage);
    let mut out = serde_json::Map::new();
    out.insert("month".into(), json!(c.month));
    out.insert("client_id".into(), json!(c.client_id));
    out.insert("client".into(), json!(c.client));
    out.insert("currency".into(), json!(c.currency));
    time(&mut out, "tracked", c.ms);
    time(&mut out, "non_billable", non_billable_ms);
    out.insert("amount_cents".into(), json!(c.earned_cents));
    out.insert(
        "non_billable_amount_cents".into(),
        json!(non_billable_cents),
    );
    out.insert(
        "billable_amount_cents".into(),
        json!(c.earned_cents - non_billable_cents),
    );
    out.insert("tax_type".into(), json!(c.tax_type));
    let rate = if c.tax_type == "vatfree" {
        0.0
    } else {
        c.tax_rate_percentage
    };
    out.insert("tax_rate_percentage".into(), json!(rate));
    out.insert("net_cents".into(), json!(net));
    out.insert("tax_cents".into(), json!(tax));
    out.insert("gross_cents".into(), json!(gross));
    let tasks: Vec<Value> = c
        .tasks
        .iter()
        .map(|t| {
            let mut row = serde_json::Map::new();
            row.insert("task_id".into(), json!(t.task_id));
            row.insert("task".into(), json!(t.task));
            row.insert("project".into(), json!(t.project));
            row.insert("identifier".into(), json!(t.identifier));
            row.insert("billable".into(), json!(t.billable));
            time(&mut row, "tracked", t.ms);
            row.insert("rate_cents".into(), json!(t.rate_cents));
            row.insert("amount_cents".into(), json!(t.earned_cents));
            Value::Object(row)
        })
        .collect();
    out.insert("tasks".into(), json!(tasks));
    let latest_total = exports.first().and_then(|x| x["total_cents"].as_i64());
    out.insert(
        "invoice".into(),
        json!({
            "exported": !exports.is_empty(),
            "exports": exports,
            "tracked_minus_exported_cents": latest_total.map(|total| c.earned_cents - total),
        }),
    );
    Value::Object(out)
}

/// Each client's months between `args.from_month` and `args.to_month` in
/// `args.timezone`. Read-only.
pub async fn earnings(
    pool: &PgPool,
    user: &str,
    args: &EarningsArgs,
    now: DateTime<Utc>,
) -> Result<Value, OpError> {
    let tz = timezone(&args.timezone)?;
    let this_month = now
        .with_timezone(&tz)
        .date_naive()
        .with_day(1)
        .expect("a first day");
    let from = match args.from_month.as_deref() {
        Some(s) => month_start("from_month", s)?,
        None => this_month,
    };
    let to = match args.to_month.as_deref() {
        Some(s) => month_start("to_month", s)?,
        None => from,
    };
    if to < from {
        return Err(refused("to_month must not be before from_month."));
    }
    let span = (to.year() - from.year()) * 12 + to.month() as i32 - from.month() as i32 + 1;
    if span > MAX_MONTHS as i32 {
        return Err(OpError::Refused(format!(
            "The range from from_month to to_month must be at most {MAX_MONTHS} months."
        )));
    }
    if let Some(id) = args.client_id.as_deref() {
        reads::client(pool, user, id)
            .await?
            .ok_or(OpError::NotFound("client"))?;
    }
    let last = (to + Months::new(1))
        .pred_opt()
        .expect("a month has a last day");
    let (start, end) = day_range(from, last, tz);
    let entries = billed(pool, user, (&start, &end), args.client_id.as_deref()).await?;
    let months = build(&entries, tz);

    let first_key = from.format("%Y-%m").to_string();
    let last_key = to.format("%Y-%m").to_string();
    let exports = sqlx::query!(
        "SELECT client_id, month, provider, total_cents, currency, created_at
         FROM invoice_exports
         WHERE user_id = $1 AND deleted_at IS NULL
           AND month >= $2 AND month <= $3
           AND ($4::text IS NULL OR client_id = $4)
         ORDER BY created_at DESC, id DESC",
        user,
        first_key,
        last_key,
        args.client_id.as_deref(),
    )
    .fetch_all(pool)
    .await?;
    let exports_of = |client: &str, month: &str| -> Vec<Value> {
        exports
            .iter()
            .filter(|x| x.client_id == client && x.month == month)
            .map(|x| {
                json!({
                    "exported_at": x.created_at,
                    "provider": x.provider,
                    "total_cents": x.total_cents,
                    "currency": x.currency,
                })
            })
            .collect()
    };

    let mut list = Vec::new();
    for clients in months.values() {
        for c in clients {
            list.push(client_json(c, &exports_of(&c.client_id, &c.month)));
        }
    }
    Ok(json!({
        "from_month": first_key,
        "to_month": last_key,
        "timezone": args.timezone,
        "months": list,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: i64 = 3_600_000;

    fn tz() -> Tz {
        "Europe/Berlin".parse().unwrap()
    }

    /// An entry of `task` (t1, t2: client A at 100 €/h; t3: client B at
    /// 200 €/h, in USD) starting at a UTC stamp.
    fn entry(task: &str, start: &str, ms: i64) -> Billed {
        let (client, rate, currency) = match task {
            "t3" => ("B", 20_000, "USD"),
            _ => ("A", 10_000, "EUR"),
        };
        Billed {
            task_id: task.to_string(),
            task: format!("Task {task}"),
            project: "P".to_string(),
            client_id: client.to_string(),
            client: format!("Client {client}"),
            currency: currency.to_string(),
            tax_type: "net".to_string(),
            tax_rate_percentage: 19.0,
            identifier: None,
            billable: true,
            rate_cents: rate,
            start_time: start.to_string(),
            duration_ms: ms,
        }
    }

    // The cases of src/utils/monthReport.test.ts and clientStats.test.ts.

    #[test]
    fn tasks_are_summed_per_client_first_started_first() {
        let months = build(
            &[
                entry("t2", "2026-07-05T07:00:00.000Z", 5 * H),
                entry("t1", "2026-07-03T07:00:00.000Z", H),
                entry("t1", "2026-07-10T07:00:00.000Z", 2 * H),
            ],
            tz(),
        );
        let july = &months["2026-07"];
        assert_eq!(july.len(), 1);
        assert_eq!(july[0].ms, 8 * H);
        assert_eq!(july[0].earned_cents, 80_000);
        let order: Vec<&str> = july[0].tasks.iter().map(|t| t.task_id.as_str()).collect();
        assert_eq!(order, vec!["t1", "t2"]);
        assert_eq!(july[0].tasks[0].earned_cents, 30_000);
        assert_eq!(july[0].tasks[1].earned_cents, 50_000);
    }

    #[test]
    fn a_tasks_earliest_start_orders_it_not_the_entry_order() {
        let months = build(
            &[
                entry("t2", "2026-07-02T07:00:00.000Z", H),
                entry("t1", "2026-07-08T07:00:00.000Z", H),
                entry("t1", "2026-07-01T07:00:00.000Z", H),
            ],
            tz(),
        );
        let order: Vec<&str> = months["2026-07"][0]
            .tasks
            .iter()
            .map(|t| t.task_id.as_str())
            .collect();
        assert_eq!(order, vec!["t1", "t2"]);
    }

    #[test]
    fn clients_are_ordered_by_time_worked_and_months_by_the_users_zone() {
        let months = build(
            &[
                entry("t1", "2026-07-03T07:00:00.000Z", 2 * H),
                entry("t3", "2026-07-03T07:00:00.000Z", 6 * H),
                // 23:30 UTC on 31 July is 1 August in Berlin
                entry("t1", "2026-07-31T23:30:00.000Z", H),
            ],
            tz(),
        );
        let july: Vec<&str> = months["2026-07"]
            .iter()
            .map(|c| c.client_id.as_str())
            .collect();
        assert_eq!(july, vec!["B", "A"]);
        assert_eq!(months["2026-07"][0].currency, "USD");
        assert_eq!(months["2026-08"][0].ms, H);
    }

    #[test]
    fn time_is_rounded_to_a_hundredth_of_an_hour_before_billing() {
        assert_eq!(earned_cents(3_600_000, 5000), 5000);
        assert_eq!(earned_cents(1_800_000, 5000), 2500);
        assert_eq!(earned_cents(3_600_000, 0), 0);
        // 10.2146 h is billed as 10.21 h: 816.80, not 817.17
        assert_eq!(earned_cents(36_772_641, 8000), 81_680);
    }

    #[test]
    fn an_exact_half_cent_rounds_up_as_in_the_app() {
        // 0.29 h at 65.50: 18.995, which the float product made 18.99
        assert_eq!(earned_cents(1_044_000, 6550), 1900);
        assert_eq!(earned_cents(1_044_000, 6549), 1899);
    }

    #[test]
    fn net_and_gross_follow_the_clients_tax_type() {
        assert_eq!(net_and_gross(10_000, "net", 19.0), (10_000, 1_900, 11_900));
        assert_eq!(
            net_and_gross(11_900, "gross", 19.0),
            (10_000, 1_900, 11_900)
        );
        assert_eq!(net_and_gross(10_000, "vatfree", 19.0), (10_000, 0, 10_000));
        assert_eq!(net_and_gross(333, "net", 7.0), (333, 23, 356));
    }

    #[test]
    fn a_month_is_written_yyyy_mm() {
        assert!(month_start("from_month", "2026-09").is_ok());
        assert!(month_start("from_month", "2026-9").is_err());
        assert!(month_start("from_month", "2026-00").is_err());
    }
}
