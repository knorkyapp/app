//! `GET /share?month=YYYY-MM`: the page a client sees. Public: the caller
//! sends only the link's token, as `Authorization: Bearer kns_…`, never in the
//! path, so it reaches no log.
//!
//! The answer is built from the fixed structs below, never from raw rows, so
//! a new column cannot leak by accident. Notes, tags, rates, ids and the
//! link's label are not in them. Only the link's sections are read and sent:
//! `working_now` for "working", and `report` for "month" or "goals", with its
//! tasks only for "month", amounts only when the link shows them too, and
//! goals only for "goals". A link with neither "month" nor "goals" ignores
//! `month`.
//!
//! Every link that does not work answers the same `404`: unknown, revoked, for
//! a deleted client, or of an account whose plan has no `client-share`. A
//! stranger learns nothing about which it is. Bad tokens are limited per
//! address, and an address over its limit gets `429` for a minute whatever
//! token it sends; `400` for a month outside what the link shows. Every
//! answer says `Cache-Control: no-store` and `X-Robots-Tag: noindex`.

use std::net::SocketAddr;

use axum::extract::{ConnectInfo, Query, State};
use axum::http::{header, HeaderMap, HeaderName, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::ops::access::has_client_share;
use crate::ops::earnings::{self, month_start, ClientMonth};
use crate::ops::limits::client_ip;
use crate::ops::reads;
use crate::ops::totals::timezone;
use crate::rest::auth::bearer;
use crate::share_links::{self, Choices, Found, Section, Working};
use crate::AppState;

const GONE: &str = "this link does not work";
const NOT_INDEXED: HeaderName = HeaderName::from_static("x-robots-tag");

#[derive(Debug, Deserialize)]
pub struct ViewQuery {
    month: Option<String>,
}

/// Everything the page shows.
#[derive(Debug, Serialize)]
struct View {
    client: String,
    color: String,
    /// Only for the "working" section.
    #[serde(skip_serializing_if = "Option::is_none")]
    working_now: Option<Vec<Working>>,
    /// Only for the "month" or "goals" section.
    #[serde(skip_serializing_if = "Option::is_none")]
    report: Option<Report>,
}

/// One month of the client's time.
#[derive(Debug, Serialize)]
struct Report {
    /// The month shown, and the first and last the page can go to.
    month: String,
    first_month: String,
    last_month: String,
    tracked_ms: i64,
    /// Only when the link shows the month with amounts.
    #[serde(skip_serializing_if = "Option::is_none")]
    amount_cents: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    currency: Option<String>,
    /// Only for the "month" section.
    #[serde(skip_serializing_if = "Option::is_none")]
    tasks: Option<Vec<ViewTask>>,
    /// Only for the "goals" section.
    #[serde(skip_serializing_if = "Option::is_none")]
    goals: Option<Vec<ViewGoal>>,
}

#[derive(Debug, Serialize)]
struct ViewTask {
    task: String,
    project: String,
    identifier: Option<String>,
    tracked_ms: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    amount_cents: Option<i64>,
}

#[derive(Debug, Serialize)]
struct ViewGoal {
    label: String,
    minutes: i64,
}

fn gone() -> Response {
    (StatusCode::NOT_FOUND, Json(json!({ "error": GONE }))).into_response()
}

fn bad_month() -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({ "error": "this link does not show that month" })),
    )
        .into_response()
}

fn internal(err: &dyn std::fmt::Display) -> Response {
    tracing::error!(error = %err, "share page: reading failed");
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "error": "Could not load this page; please try again." })),
    )
        .into_response()
}

/// The link the headers' token opens, if it works.
async fn working_link(state: &AppState, headers: &HeaderMap) -> Result<Option<Found>, sqlx::Error> {
    let Some(token) = bearer(headers).filter(|t| share_links::looks_like_token(t)) else {
        return Ok(None);
    };
    let Some(link) = share_links::lookup(&state.pool, token).await? else {
        return Ok(None);
    };
    let paid = has_client_share(&state.pool, &state.default_capabilities, &link.user_id).await?;
    Ok(paid.then_some(link))
}

/// The month to show, and the page's first and last month, from what was asked
/// for; `None` when the month is outside them. A link's first month can be just
/// ahead of "this month" when the clock is near a month's end, so the last
/// month is never before the first.
fn months(
    asked: Option<&str>,
    start: NaiveDate,
    now: DateTime<Utc>,
    tz: chrono_tz::Tz,
) -> Option<(NaiveDate, NaiveDate)> {
    let this_month = now
        .with_timezone(&tz)
        .date_naive()
        .with_day(1)
        .expect("a first day");
    let last = this_month.max(start);
    let month = match asked {
        Some(asked) => month_start("month", asked).ok()?,
        None => last,
    };
    (start <= month && month <= last).then_some((month, last))
}

/// The report of `month`, with only what `choices` shows.
fn report_of(
    month_report: Option<ClientMonth>,
    goals: Option<Vec<ViewGoal>>,
    choices: &Choices,
    (month, first, last): (NaiveDate, NaiveDate, NaiveDate),
) -> Report {
    let key = |m: NaiveDate| m.format("%Y-%m").to_string();
    let show_tasks = choices.shows(Section::Month);
    let show_amounts = show_tasks && choices.show_amounts;
    let (tracked_ms, amount, currency, tasks) = match month_report {
        Some(r) => (r.ms, r.earned_cents, Some(r.currency), r.tasks),
        None => (0, 0, None, Vec::new()),
    };
    let tasks = tasks
        .into_iter()
        .map(|t| ViewTask {
            task: t.task,
            project: t.project,
            identifier: t.identifier,
            tracked_ms: t.ms,
            amount_cents: show_amounts.then_some(t.earned_cents),
        })
        .collect();
    Report {
        month: key(month),
        first_month: key(first),
        last_month: key(last),
        tracked_ms,
        amount_cents: show_amounts.then_some(amount),
        currency: currency.filter(|_| show_amounts),
        tasks: show_tasks.then_some(tasks),
        goals,
    }
}

/// `answer` marked as not for caches or search engines: every answer of this
/// route, refusals too.
fn private(answer: Response) -> Response {
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (NOT_INDEXED, "noindex"),
        ],
        answer,
    )
        .into_response()
}

fn too_many() -> Response {
    (
        StatusCode::TOO_MANY_REQUESTS,
        Json(json!({ "error": "too many requests; slow down" })),
    )
        .into_response()
}

pub async fn view(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(query): Query<ViewQuery>,
) -> Response {
    private(answer(&state, peer, &headers, query.month.as_deref()).await)
}

async fn answer(
    state: &AppState,
    peer: SocketAddr,
    headers: &HeaderMap,
    month: Option<&str>,
) -> Response {
    // an address over its limit is refused before its token is looked at,
    // so guessing on past the limit finds nothing
    let ip = client_ip(headers, peer, state.trust_proxy_header);
    if state.limits.address_blocked(ip) {
        return too_many();
    }
    let link = match working_link(state, headers).await {
        Ok(Some(link)) => link,
        Ok(None) if state.limits.address_allowed(ip) => return gone(),
        Ok(None) => return too_many(),
        Err(err) => return internal(&err),
    };
    let answer = match load(state, &link, month).await {
        Ok(Loaded::View(view)) => view,
        Ok(Loaded::Gone) => return gone(),
        Ok(Loaded::BadMonth) => return bad_month(),
        Err(err) => return internal(&err),
    };
    if let Err(err) = share_links::touch(&state.pool, &link.id).await {
        // the page may still show; only the "last viewed" date lags
        tracing::warn!(error = %err, "share page: could not note the view");
    }
    Json(answer).into_response()
}

enum Loaded {
    View(Box<View>),
    Gone,
    BadMonth,
}

async fn load(state: &AppState, link: &Found, asked: Option<&str>) -> Result<Loaded, sqlx::Error> {
    let pool = &state.pool;
    let (user, client_id) = (link.user_id.as_str(), link.client_id.as_str());
    let choices = &link.choices;
    let Some((client, color)) = client_label(pool, user, client_id).await? else {
        return Ok(Loaded::Gone);
    };
    let working_now = if choices.shows(Section::Working) {
        Some(share_links::working_now(pool, user, client_id).await?)
    } else {
        None
    };
    let report = if choices.shows(Section::Month) || choices.shows(Section::Goals) {
        match load_report(pool, user, client_id, choices, asked).await? {
            Some(report) => Some(report),
            None => return Ok(Loaded::BadMonth),
        }
    } else {
        None
    };
    Ok(Loaded::View(Box::new(View {
        client,
        color,
        working_now,
        report,
    })))
}

/// The report of the month `asked` for; `None` when the link does not show
/// that month.
async fn load_report(
    pool: &sqlx::PgPool,
    user: &str,
    client_id: &str,
    choices: &Choices,
    asked: Option<&str>,
) -> Result<Option<Report>, sqlx::Error> {
    // both were checked when the link was saved
    let (Ok(tz), Ok(start)) = (
        timezone(&choices.timezone),
        month_start("start_month", &choices.start_month),
    ) else {
        return Ok(None);
    };
    let Some((month, last)) = months(asked, start, Utc::now(), tz) else {
        return Ok(None);
    };
    let month_report = earnings::client_month(pool, user, client_id, month, tz).await?;
    let goals = if choices.shows(Section::Goals) {
        let rows = reads::goals_by_client(pool, user, Some(client_id)).await?;
        Some(
            rows.into_iter()
                .map(|g| ViewGoal {
                    label: g.label,
                    minutes: g.minutes,
                })
                .collect(),
        )
    } else {
        None
    };
    Ok(Some(report_of(
        month_report,
        goals,
        choices,
        (month, start, last),
    )))
}

/// A live client's name and colour.
async fn client_label(
    pool: &sqlx::PgPool,
    user: &str,
    id: &str,
) -> Result<Option<(String, String)>, sqlx::Error> {
    let row = sqlx::query!(
        "SELECT name, color FROM clients WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL",
        user,
        id,
    )
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|r| (r.name, r.color)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use chrono_tz::Europe::Berlin;

    fn first(month: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, month, 1).unwrap()
    }

    #[test]
    fn this_month_is_shown_unless_another_is_asked_for() {
        let now = Utc.with_ymd_and_hms(2026, 9, 15, 12, 0, 0).unwrap();
        assert_eq!(
            months(None, first(7), now, Berlin),
            Some((first(9), first(9)))
        );
        assert_eq!(
            months(Some("2026-08"), first(7), now, Berlin),
            Some((first(8), first(9)))
        );
    }

    #[test]
    fn a_month_before_the_start_or_ahead_is_refused() {
        let now = Utc.with_ymd_and_hms(2026, 9, 15, 12, 0, 0).unwrap();
        assert_eq!(months(Some("2026-06"), first(7), now, Berlin), None);
        assert_eq!(months(Some("2026-10"), first(7), now, Berlin), None);
        assert_eq!(months(Some("nonsense"), first(7), now, Berlin), None);
    }

    #[test]
    fn the_month_follows_the_links_time_zone() {
        // already September in Berlin, still August in UTC
        let now = Utc.with_ymd_and_hms(2026, 8, 31, 23, 0, 0).unwrap();
        assert_eq!(
            months(None, first(7), now, Berlin),
            Some((first(9), first(9)))
        );
    }
}
