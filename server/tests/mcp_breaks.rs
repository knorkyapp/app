//! `start_break` and `end_break`: a break stops the timers and is recorded
//! as the app records one; ending a break the assistant started brings back
//! what it stopped.

mod common;

use chrono::{Duration, Utc};
use common::mcp::{breaks_on, seed_catalog, setting, Catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, put, Device};
use serde_json::{json, Value};

fn iso(t: chrono::DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// A running entry for `task` owned by `dev`, started an hour ago.
fn running(op: i64, dev: &Device, task: &str) -> Value {
    let beat = iso(Utc::now() - Duration::seconds(5));
    put(
        op,
        "time_entries",
        &new_id("entry"),
        json!({"task_id": task, "start_time": iso(Utc::now() - Duration::hours(1)),
            "duration_ms": 0, "created_at": beat, "updated_at": beat,
            "owner_device_id": dev.device_id, "heartbeat_at": beat}),
    )
}

async fn add_task(h: &McpHarness, c: &Catalog, title: &str) -> String {
    let id = new_id("task");
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "tasks",
                &id,
                json!({"project_id": c.website, "title": title, "created_at": t, "updated_at": t})
            )]),
        )
        .await;
    id
}

/// The catalog, for an account with breaks switched on.
async fn seed(h: &McpHarness, user: &str) -> Catalog {
    let c = seed_catalog(h, user).await;
    breaks_on(h, &c).await;
    c
}

async fn breaks_of(h: &McpHarness, user: &str) -> Vec<Value> {
    sqlx::query_scalar(
        "SELECT to_jsonb(b) - 'server_updated_at' FROM breaks b
         WHERE user_id = $1 ORDER BY start_time, id",
    )
    .bind(user)
    .fetch_all(&h.inner.pool)
    .await
    .expect("reading breaks back")
}

/// The tasks with a running entry, sorted, and who owns each entry.
async fn running_tasks(h: &McpHarness, user: &str) -> Vec<(String, Option<String>)> {
    sqlx::query_as(
        "SELECT task_id, owner_device_id FROM time_entries
         WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL
         ORDER BY task_id",
    )
    .bind(user)
    .fetch_all(&h.inner.pool)
    .await
    .expect("reading running entries")
}

#[tokio::test]
async fn start_break_stops_every_timer_and_records_a_break() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed(&h, &user).await;
    let other = add_task(&h, &c, "Other").await;
    h.inner
        .upload_ok(
            &c.device,
            json!([
                running(1, &c.device, &c.open),
                running(2, &c.device, &other)
            ]),
        )
        .await;

    let answer = h
        .call(&h.token(&user), "start_break", json!({"note": "Lunch"}))
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["stopped"].as_array().unwrap().len(), 2);
    assert!(running_tasks(&h, &user).await.is_empty());
    let breaks = breaks_of(&h, &user).await;
    assert_eq!(breaks.len(), 1);
    let b = &breaks[0];
    assert_eq!(b["note"], "Lunch");
    assert_eq!(b["owner_device_id"], "ai-assistant");
    assert_eq!(b["end_time"], Value::Null);
    assert_eq!(b["start_time"], answer.json["break_started_at"]);
    // the stopped entries end at the very instant the break starts
    let ends: Vec<String> =
        sqlx::query_scalar("SELECT end_time FROM time_entries WHERE user_id = $1")
            .bind(&user)
            .fetch_all(&h.inner.pool)
            .await
            .unwrap();
    assert!(ends.iter().all(|e| *e == b["start_time"]), "{ends:?}");

    let now = h
        .call(&h.token(&user), "get_running_timers", json!({}))
        .await;
    assert_eq!(now.json["running"], json!([]));
    assert_eq!(now.json["break"]["note"], "Lunch");
    assert_eq!(now.json["break"]["started_by"], "ai_assistant");
}

#[tokio::test]
async fn a_break_already_running_is_joined_not_doubled() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let token = h.token(&user);
    seed(&h, &user).await;

    let first = h.call(&token, "start_break", json!({})).await;
    let second = h.call(&token, "start_break", json!({})).await;

    assert!(!second.is_error, "{}", second.text);
    assert_eq!(second.json["already_on_break"], true);
    assert_eq!(
        second.json["break_started_at"],
        first.json["break_started_at"]
    );
    assert_eq!(breaks_of(&h, &user).await.len(), 1);
}

#[tokio::test]
async fn end_break_resumes_what_the_assistants_break_stopped() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let token = h.token(&user);
    let c = seed(&h, &user).await;
    let (other, finished) = (
        add_task(&h, &c, "Other").await,
        add_task(&h, &c, "Finished").await,
    );
    h.inner
        .upload_ok(
            &c.device,
            json!([
                running(1, &c.device, &c.open),
                running(2, &c.device, &other),
                running(3, &c.device, &finished),
            ]),
        )
        .await;
    h.call(&token, "start_break", json!({})).await;
    // meanwhile one task is marked done: it stays stopped
    let done = h
        .call(
            &token,
            "set_task_done",
            json!({"task_id": finished, "done": true}),
        )
        .await;
    assert!(!done.is_error, "{}", done.text);

    let answer = h.call(&token, "end_break", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["ended"], true);
    let mut resumed: Vec<&str> = answer.json["resumed"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["task_id"].as_str().unwrap())
        .collect();
    resumed.sort();
    let mut expected = vec![c.open.as_str(), other.as_str()];
    expected.sort();
    assert_eq!(resumed, expected);
    let mut now_running = running_tasks(&h, &user).await;
    now_running.sort();
    let ai = Some("ai-assistant".to_string());
    let mut want = vec![(c.open.clone(), ai.clone()), (other.clone(), ai)];
    want.sort();
    assert_eq!(now_running, want);
    let b = &breaks_of(&h, &user).await[0];
    assert_eq!(b["end_time"], answer.json["break_ended_at"]);
}

#[tokio::test]
async fn end_break_without_resume_leaves_the_timers_stopped() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let token = h.token(&user);
    let c = seed(&h, &user).await;
    h.inner
        .upload_ok(&c.device, json!([running(1, &c.device, &c.open)]))
        .await;
    h.call(&token, "start_break", json!({})).await;

    let answer = h.call(&token, "end_break", json!({"resume": false})).await;

    assert_eq!(answer.json["resumed"], json!([]));
    assert!(running_tasks(&h, &user).await.is_empty());
}

#[tokio::test]
async fn ending_an_apps_break_resumes_nothing_and_says_why() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed(&h, &user).await;
    let start = iso(Utc::now() - Duration::minutes(30));
    let pause = new_id("break");
    h.inner
        .upload_ok(
            &c.device,
            json!([put(1, "breaks", &pause, json!({"start_time": start, "owner_device_id": c.device.device_id, "created_at": start, "updated_at": start}))]),
        )
        .await;

    let answer = h.call(&h.token(&user), "end_break", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["ended"], true);
    assert_eq!(answer.json["minutes"], 30);
    assert_eq!(answer.json["resumed"], json!([]));
    assert!(answer.json["message"]
        .as_str()
        .unwrap()
        .contains("started in an app"));
    let row = h.inner.row("breaks", &pause).await.unwrap();
    assert_eq!(row["end_time"], answer.json["break_ended_at"]);
}

#[tokio::test]
async fn end_break_with_none_running_says_so() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    seed(&h, &user).await;

    let answer = h.call(&h.token(&user), "end_break", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["ended"], false);
    assert_eq!(
        answer.json["message"],
        "No break is running; nothing was ended."
    );
}

#[tokio::test]
async fn ending_a_break_the_api_started_resumes_nothing_and_says_so() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed(&h, &user).await;
    let token = h.token(&user);
    let started = h
        .call(&token, "start_timer", json!({"task_id": c.open}))
        .await;
    assert!(!started.is_error, "{}", started.text);
    let on_break = h.call(&token, "start_break", json!({})).await;
    assert!(!on_break.is_error, "{}", on_break.text);
    let pause: String =
        sqlx::query_scalar("SELECT id FROM breaks WHERE user_id = $1 AND end_time IS NULL")
            .bind(&user)
            .fetch_one(&h.inner.pool)
            .await
            .expect("the running break");
    common::banker::hand_to_api(&h, "breaks", &pause).await;

    let now = h.call(&token, "get_running_timers", json!({})).await;
    assert_eq!(now.json["break"]["started_by"], "api", "{}", now.text);
    let answer = h.call(&token, "end_break", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["ended"], true);
    assert_eq!(answer.json["resumed"], json!([]), "{}", answer.text);
    assert_eq!(
        answer.json["message"],
        "This break was started through the API; resume what it stopped with start_timer."
    );
}

#[tokio::test]
async fn start_break_is_refused_while_breaks_are_off() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    h.inner
        .upload_ok(&c.device, json!([running(1, &c.device, &c.open)]))
        .await;

    let answer = h.call(&h.token(&user), "start_break", json!({})).await;

    assert!(answer.is_error, "{}", answer.text);
    assert!(answer.text.contains("Breaks are off"), "{}", answer.text);
    assert!(breaks_of(&h, &user).await.is_empty());
    assert_eq!(running_tasks(&h, &user).await.len(), 1, "the timer runs on");
}

#[tokio::test]
async fn the_breaks_setting_written_last_counts() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    // two devices offline each wrote a row: on, then off
    h.inner
        .upload_ok(
            &c.device,
            json!([
                setting(1, "breaks_enabled", "true", "2026-10-01T08:00:00.000Z"),
                setting(2, "breaks_enabled", "false", "2026-10-02T08:00:00.000Z"),
            ]),
        )
        .await;

    let answer = h.call(&h.token(&user), "start_break", json!({})).await;

    assert!(answer.is_error, "{}", answer.text);
    assert!(breaks_of(&h, &user).await.is_empty());
}

#[tokio::test]
async fn the_tool_says_it_needs_breaks_switched_on() {
    let h = McpHarness::start().await;
    let token = h.token(&unique_user_id("mcp"));
    let list: Value = h
        .rpc(
            Some(&token),
            json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}),
        )
        .await
        .json()
        .await
        .unwrap();
    let start = list["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "start_break")
        .expect("start_break is listed");
    let says = start["description"].as_str().unwrap();
    assert!(says.contains("switched on"), "{says}");
}
