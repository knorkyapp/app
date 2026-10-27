//! `get_goal_progress`: each goal measured against this month, over rows
//! seeded through the real upload path. The month is the real current one,
//! so the expected spread comes from the crate's own `plan` and
//! `working_days`, which `goals.rs` tests against fixed dates.

mod common;

use std::collections::HashMap;

use chrono::{Duration, Utc};
use common::mcp::{seed_catalog, Catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, patch, put};
use serde_json::{json, Value};
use sync_api::ops::clock::{hm, iso, minutes};
use sync_api::ops::goals::{catch_up_week, even_week, plan, week_of, working_days};

const H: i64 = 3_600_000;

/// Goals of `minutes` each for the catalog's client, and a deleted one;
/// their ids in the same order.
async fn add_goals(h: &McpHarness, c: &Catalog, goals: &[(&str, i64)]) -> Vec<String> {
    let t = "2026-10-01T08:00:00.000Z";
    let ids: Vec<String> = goals.iter().map(|_| new_id("goal")).collect();
    let mut ops: Vec<Value> = goals
        .iter()
        .zip(&ids)
        .enumerate()
        .map(|(i, ((label, m), id))| {
            put(i as i64 + 1, "client_goals", id, json!({"client_id": c.client, "label": label, "minutes": m, "created_at": t, "updated_at": t}))
        })
        .collect();
    let gone = new_id("goal");
    let n = ops.len() as i64;
    ops.push(put(n + 1, "client_goals", &gone, json!({"client_id": c.client, "label": "Removed", "minutes": 60, "created_at": t, "updated_at": t})));
    ops.push(patch(
        n + 2,
        "client_goals",
        &gone,
        json!({"deleted_at": t, "updated_at": t}),
    ));
    h.inner.upload_ok(&c.device, Value::Array(ops)).await;
    ids
}

/// A finished 2 h entry on the catalog's open task, started at today's
/// UTC midnight: this month and today, whenever the test runs.
async fn two_hours_today(h: &McpHarness, c: &Catalog) {
    let start = Utc::now()
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_utc();
    let (s, e) = (iso(start), iso(start + Duration::hours(2)));
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "time_entries",
                &new_id("entry"),
                json!({"task_id": c.open, "note": "", "start_time": s, "end_time": e,
                       "duration_ms": 2 * H, "created_at": s, "updated_at": e,
                       "deleted_at": null, "owner_device_id": null, "heartbeat_at": null})
            )]),
        )
        .await;
}

fn time(ms: f64) -> (i64, String) {
    let ms = ms.round() as i64;
    (minutes(ms), hm(ms))
}

#[tokio::test]
async fn each_goal_says_what_is_left_of_it() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-goals");
    let c = seed_catalog(&h, &user).await;
    let ids = add_goals(&h, &c, &[("Desired", 7200), ("", 1800)]).await;
    two_hours_today(&h, &c).await;

    let answer = h
        .call(
            &h.token(&user),
            "get_goal_progress",
            json!({"timezone": "UTC"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let today = Utc::now().date_naive();
    let days = working_days(today, &HashMap::new());
    let on_duty = days.iter().any(|(d, w)| *d == today && *w);
    let left = days.iter().filter(|(d, w)| *d >= today && *w).count() as u32;
    assert_eq!(answer.json["today_is_working_day"], on_duty);
    assert_eq!(answer.json["working_days_left_including_today"], left);

    let clients = answer.json["clients"].as_array().unwrap();
    assert_eq!(clients.len(), 1, "only the client with goals");
    let acme = &clients[0];
    assert_eq!(acme["client_id"], json!(c.client));
    assert_eq!(acme["tracked_this_month_minutes"], 120);
    assert_eq!(acme["tracked_today_hm"], "2:00");

    let goals = acme["goals"].as_array().unwrap();
    assert_eq!(goals.len(), 2, "the deleted goal is left out");
    for (goal, (id, target)) in goals.iter().zip([(&ids[1], 1800), (&ids[0], 7200)]) {
        let p = plan(2.0 * H as f64, 2.0 * H as f64, target, left, on_duty);
        assert_eq!(goal["id"], json!(id), "ascending by target");
        assert_eq!(goal["target_minutes"], target);
        assert_eq!(goal["remaining_minutes"], target - 120);
        assert_eq!(goal["reached"], false);
        let (m, s) = time(p.today_left_ms);
        assert_eq!(
            (
                goal["today_left_minutes"].as_i64().unwrap(),
                goal["today_left_hm"].as_str().unwrap()
            ),
            (m, s.as_str())
        );
        let (m, s) = time(p.per_day_ms);
        assert_eq!(
            (
                goal["per_day_after_today_minutes"].as_i64().unwrap(),
                goal["per_day_after_today_hm"].as_str().unwrap()
            ),
            (m, s.as_str())
        );
    }
    assert_eq!(goals[0]["label"], "");
    assert_eq!(goals[1]["label"], "Desired");
}

#[tokio::test]
async fn a_day_switched_off_in_the_month_plan_is_no_working_day() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-goals");
    let c = seed_catalog(&h, &user).await;
    add_goals(&h, &c, &[("Minimum", 600)]).await;
    let today = Utc::now().date_naive().to_string();
    let t = "2026-10-01T08:00:00.000Z";
    let (older, newer) = (new_id("day"), new_id("day"));
    // two devices wrote the same day; the newer row counts
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(1, "working_days", &older, json!({"day": today, "working": 1, "created_at": t, "updated_at": t})),
                put(2, "working_days", &newer, json!({"day": today, "working": 0, "created_at": t, "updated_at": "2026-10-02T08:00:00.000Z"})),
            ]),
        )
        .await;

    let answer = h
        .call(
            &h.token(&user),
            "get_goal_progress",
            json!({"timezone": "UTC", "client_id": c.client}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["today_is_working_day"], false);
    assert_eq!(
        answer.json["clients"][0]["goals"][0]["today_left_minutes"],
        0
    );
}

#[tokio::test]
async fn a_named_client_without_goals_has_an_empty_list() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-goals");
    let c = seed_catalog(&h, &user).await;

    let answer = h
        .call(
            &h.token(&user),
            "get_goal_progress",
            json!({"timezone": "Europe/Berlin", "client_id": c.client}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["clients"][0]["client"], "Acme");
    assert_eq!(answer.json["clients"][0]["goals"], json!([]));
}

#[tokio::test]
async fn another_users_client_reads_as_missing() {
    let h = McpHarness::start().await;
    let (a, b) = (unique_user_id("mcp-a"), unique_user_id("mcp-b"));
    seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;

    let answer = h
        .call(
            &h.token(&a),
            "get_goal_progress",
            json!({"timezone": "UTC", "client_id": theirs.client}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(answer.text, "No client with that id in your account.");
}

#[tokio::test]
async fn an_unknown_time_zone_is_refused() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-goals");

    let answer = h
        .call(
            &h.token(&user),
            "get_goal_progress",
            json!({"timezone": "Mars/Base"}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(
        answer.text,
        "timezone must be an IANA time zone such as Europe/Berlin."
    );
}

#[tokio::test]
async fn each_goal_has_this_weeks_targets_the_two_ways_the_app_shows_them() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-goals");
    let c = seed_catalog(&h, &user).await;
    add_goals(&h, &c, &[("", 6000)]).await;
    two_hours_today(&h, &c).await;

    let answer = h
        .call(
            &h.token(&user),
            "get_goal_progress",
            json!({"timezone": "UTC", "week_start": "sunday"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let today = Utc::now().date_naive();
    let week = week_of(today, chrono::Weekday::Sun);
    assert_eq!(answer.json["week"]["from"], week[0].to_string());
    assert_eq!(answer.json["week"]["to"], week[6].to_string());
    let acme = &answer.json["clients"][0];
    assert_eq!(acme["tracked_this_week_minutes"], 120);
    let days = working_days(today, &HashMap::new());
    let goal = &acme["goals"][0];
    let catch_up = catch_up_week(6000, 2.0 * H as f64, 2.0 * H as f64, &week, &days, today);
    let even = even_week(6000, &week, &days, today);
    assert_eq!(
        goal["week"]["catch_up"]["target_minutes"],
        time(catch_up.target_ms).0
    );
    assert_eq!(
        goal["week"]["even"]["target_minutes"],
        time(even.target_ms).0
    );
    assert_eq!(
        goal["week"]["even"]["left_minutes"],
        time(even.target_ms - 2.0 * H as f64).0
    );
}

#[tokio::test]
async fn a_month_gone_by_says_how_it_ended() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-goals");
    let c = seed_catalog(&h, &user).await;
    add_goals(&h, &c, &[("Min", 120), ("", 300)]).await;
    let (s, e) = ("2026-03-10T08:00:00.000Z", "2026-03-10T11:00:00.000Z");
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "time_entries",
                &new_id("entry"),
                json!({"task_id": c.open, "start_time": s, "end_time": e,
                       "duration_ms": 3 * H, "created_at": s, "updated_at": e})
            )]),
        )
        .await;
    let token = h.token(&user);

    let answer = h
        .call(
            &token,
            "get_goal_progress",
            json!({"timezone": "UTC", "month": "2026-03"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["month"], "2026-03");
    assert_eq!(answer.json["working_days_in_month"], 22);
    let acme = &answer.json["clients"][0];
    assert_eq!(acme["tracked_minutes"], 180);
    let goals = acme["goals"].as_array().unwrap();
    assert_eq!(goals[0]["reached"], true);
    assert_eq!(goals[0]["over_by_hm"], "1:00");
    assert_eq!(goals[1]["reached"], false);
    assert_eq!(goals[1]["short_by_minutes"], 120);

    let ahead = Utc::now().date_naive() + Duration::days(62);
    let refused = h
        .call(
            &token,
            "get_goal_progress",
            json!({"timezone": "UTC", "month": ahead.format("%Y-%m").to_string()}),
        )
        .await;
    assert!(refused.is_error);
    assert_eq!(
        refused.text,
        "month must be this month or one gone by; a month ahead has nothing tracked."
    );
}
