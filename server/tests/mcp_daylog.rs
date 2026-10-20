//! `get_day_log`: the entries themselves between two local dates, with
//! their notes and a total per day. An entry counts on the local day it
//! started, as in `get_time_totals`.

mod common;

use common::mcp::{seed_catalog, Catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, put};
use serde_json::{json, Value};

const BERLIN: &str = "Europe/Berlin";

fn finished(op: i64, task: &str, start: &str, end: &str, ms: i64, note: &str) -> Value {
    put(
        op,
        "time_entries",
        &new_id("entry"),
        json!({"task_id": task, "note": note, "start_time": start, "end_time": end,
               "duration_ms": ms, "created_at": start, "updated_at": end,
               "deleted_at": null, "owner_device_id": null, "heartbeat_at": null}),
    )
}

/// Three entries around Berlin's midnight of 5–6 Oct 2026 (UTC+2), and one
/// on a task of a project without a client.
async fn seed(h: &McpHarness, c: &Catalog) {
    let (project, task) = (new_id("project"), new_id("task"));
    let t = "2026-10-01T08:00:00.000Z";
    let ws = &c.device.workspace;
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(1, "projects", &project, json!({"workspace_id": ws, "name": "Own", "color": "#000", "created_at": t, "updated_at": t})),
                put(2, "tasks", &task, json!({"project_id": project, "title": "Side thing", "created_at": t, "updated_at": t})),
                finished(3, &c.open, "2026-10-05T07:30:00.000Z", "2026-10-05T08:30:00.000Z", 3_600_000, "standup and mail"),
                finished(4, &c.open, "2026-10-05T21:30:00.000Z", "2026-10-05T22:00:00.000Z", 1_800_000, "late fix"),
                finished(5, &c.open, "2026-10-05T22:30:00.000Z", "2026-10-05T22:45:00.000Z", 900_000, ""),
                finished(6, &task, "2026-10-05T10:00:00.000Z", "2026-10-05T10:20:00.000Z", 1_200_000, "own"),
            ]),
        )
        .await;
}

fn notes(answer: &Value) -> Vec<&str> {
    answer["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["note"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn one_day_lists_its_entries_oldest_first_with_their_notes() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-log");
    let c = seed_catalog(&h, &user).await;
    seed(&h, &c).await;

    let answer = h
        .call(
            &h.token(&user),
            "get_day_log",
            json!({"from_date": "2026-10-05", "timezone": BERLIN}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    // 00:30 on the 6th in Berlin is the next day
    assert_eq!(notes(&answer.json), ["standup and mail", "own", "late fix"]);
    assert_eq!(
        answer.json["entries"][0],
        json!({"entry_id": answer.json["entries"][0]["entry_id"], "day": "2026-10-05",
               "started_at": "2026-10-05T09:30:00+02:00", "ended_at": "2026-10-05T10:30:00+02:00",
               "running": false, "minutes": 60, "hm": "1:00", "task_id": c.open,
               "task": "Write invoice", "project": "Website", "client": "Acme",
               "note": "standup and mail"})
    );
    assert_eq!(answer.json["entries"][1]["client"], Value::Null);
    assert_eq!(answer.json["total_hm"], "1:50");
    assert_eq!(answer.json["to_date"], "2026-10-05");
}

#[tokio::test]
async fn a_range_totals_each_day_and_a_client_filter_narrows_it() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-log");
    let c = seed_catalog(&h, &user).await;
    seed(&h, &c).await;

    let answer = h
        .call(
            &h.token(&user),
            "get_day_log",
            json!({"from_date": "2026-10-05", "to_date": "2026-10-06",
                   "timezone": BERLIN, "client_id": c.client}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(notes(&answer.json), ["standup and mail", "late fix", ""]);
    assert_eq!(
        answer.json["days"],
        json!([{"day": "2026-10-05", "minutes": 90, "hm": "1:30"},
               {"day": "2026-10-06", "minutes": 15, "hm": "0:15"}])
    );
}

#[tokio::test]
async fn ranges_longer_than_a_month_or_backwards_are_refused() {
    let h = McpHarness::start().await;
    let token = h.token(&unique_user_id("mcp-log"));

    let long = h
        .call(
            &token,
            "get_day_log",
            json!({"from_date": "2026-10-01", "to_date": "2026-11-01", "timezone": BERLIN}),
        )
        .await;
    let back = h
        .call(
            &token,
            "get_day_log",
            json!({"from_date": "2026-10-05", "to_date": "2026-10-04", "timezone": BERLIN}),
        )
        .await;

    assert!(long.is_error);
    assert_eq!(
        long.text,
        "The range from from_date to to_date must be at most 31 days."
    );
    assert!(back.is_error);
    assert_eq!(back.text, "to_date must not be before from_date.");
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
            "get_day_log",
            json!({"from_date": "2026-10-05", "timezone": BERLIN, "client_id": theirs.client}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(answer.text, "No client with that id in your account.");
}
