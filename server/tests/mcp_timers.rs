//! The timer tools: start, stop, stop all, what runs, and done. The server
//! acts as one more device (`ai-assistant`); every credit follows the 1/N
//! rule. Expected values are computed here, from this test's own clock
//! readings and its own copy of the time format — never from the code under
//! test.

mod common;

use chrono::{DateTime, Duration, Utc};
use common::mcp::{seed_catalog, Catalog, McpHarness, ToolAnswer};
use common::unique_user_id;
use common::upload::{new_id, put, Device};
use serde_json::{json, Value};

/// A UTC instant as the apps write it, `YYYY-MM-DDTHH:MM:SS.mmmZ`.
fn iso(t: DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn at(s: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(s)
        .expect("an RFC 3339 timestamp")
        .with_timezone(&Utc)
}

/// A running entry for `task`, owned by `dev`, banked `banked_ms` at a
/// heartbeat `ago` seconds before now.
fn running(op: i64, dev: &Device, id: &str, task: &str, banked_ms: i64, ago: i64) -> Value {
    let beat = iso(Utc::now() - Duration::seconds(ago));
    put(
        op,
        "time_entries",
        id,
        json!({"task_id": task, "start_time": iso(Utc::now() - Duration::hours(1)),
            "duration_ms": banked_ms, "created_at": beat, "updated_at": beat,
            "owner_device_id": dev.device_id, "heartbeat_at": beat}),
    )
}

/// A new open task titled `title` in the catalog's "Website".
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

/// Every entry row of `task`, oldest first.
async fn entries_of(h: &McpHarness, task: &str) -> Vec<Value> {
    sqlx::query_scalar(
        "SELECT to_jsonb(e) - 'server_updated_at' FROM time_entries e
         WHERE task_id = $1 ORDER BY start_time, id",
    )
    .bind(task)
    .fetch_all(&h.inner.pool)
    .await
    .expect("reading entries back")
}

async fn open_entries_of(h: &McpHarness, task: &str) -> Vec<Value> {
    entries_of(h, task)
        .await
        .into_iter()
        .filter(|e| e["end_time"].is_null())
        .collect()
}

async fn open_count(h: &McpHarness, user: &str) -> i64 {
    sqlx::query_scalar(
        "SELECT COUNT(*) FROM time_entries
         WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL",
    )
    .bind(user)
    .fetch_one(&h.inner.pool)
    .await
    .expect("counting open entries")
}

/// Asserts the stored stamp `s` lies within `[before, after]`, compared as
/// the app compares stamps: as strings.
fn assert_between(s: &str, before: DateTime<Utc>, after: DateTime<Utc>) {
    let (lo, hi) = (iso(before), iso(after));
    assert!(
        lo.as_str() <= s && s <= hi.as_str(),
        "{s} not in [{lo}, {hi}]"
    );
}

/// Asserts `e` is stopped as the app stops an entry: an end, no owner, no
/// heartbeat, `updated_at == end_time`, the end within `[before, after]`.
fn assert_stopped(e: &Value, before: DateTime<Utc>, after: DateTime<Utc>) {
    let end = e["end_time"].as_str().expect("an end_time");
    assert_between(end, before, after);
    assert_eq!(e["owner_device_id"], Value::Null, "{e}");
    assert_eq!(e["heartbeat_at"], Value::Null, "{e}");
    assert_eq!(e["updated_at"], e["end_time"], "{e}");
}

/// The credit of an entry banked `banked` at `beat_lo..=beat_hi` (bounds of
/// its heartbeat as this test knows them) and stopped within
/// `[before, after]` while `n` timers ran: `[lo, hi]` in ms, with a few ms
/// for the millisecond truncation of stored stamps.
fn credit_bounds(
    banked: i64,
    beat_lo: DateTime<Utc>,
    beat_hi: DateTime<Utc>,
    before: DateTime<Utc>,
    after: DateTime<Utc>,
    n: i64,
) -> (i64, i64) {
    const SLACK_MS: i64 = 3;
    let shortest = (before - beat_hi).num_milliseconds();
    let longest = (after - beat_lo).num_milliseconds();
    (
        banked + shortest / n - SLACK_MS,
        banked + longest / n + SLACK_MS,
    )
}

fn assert_within(value: i64, (lo, hi): (i64, i64), what: &str) {
    assert!(
        lo <= value && value <= hi,
        "{what}: {value} not in [{lo}, {hi}]"
    );
}

#[tokio::test]
async fn start_timer_opens_an_entry_owned_by_the_assistant() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;

    let before = Utc::now();
    let answer = h
        .call(&h.token(&user), "start_timer", json!({"task_id": c.open}))
        .await;
    let after = Utc::now();

    assert!(!answer.is_error, "{}", answer.text);
    let open = open_entries_of(&h, &c.open).await;
    assert_eq!(open.len(), 1, "{open:?}");
    let e = &open[0];
    assert_eq!(e["user_id"], user);
    assert_eq!(e["duration_ms"], 0);
    assert_eq!(e["note"], "");
    assert_eq!(e["owner_device_id"], "ai-assistant");
    assert_eq!(e["deleted_at"], Value::Null);
    let start = e["start_time"].as_str().unwrap();
    assert_eq!(e["heartbeat_at"], start);
    assert_eq!(e["created_at"], start);
    assert_eq!(e["updated_at"], start);
    assert_between(start, before, after);
    assert_eq!(
        start,
        iso(at(start)),
        "written exactly as the app writes it"
    );
    assert_eq!(
        answer.json,
        json!({"started": {"task_id": c.open, "task": "Write invoice", "started_at": start},
               "stopped": [], "break_ended": false})
    );
}

#[tokio::test]
async fn only_stops_every_other_timer_with_its_shared_credit() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let (a, b) = (
        add_task(&h, &c, "Task A").await,
        add_task(&h, &c, "Task B").await,
    );
    let target = add_task(&h, &c, "Task C").await;
    let phone = h.inner.device(&user, "phone");
    let (ea, eb) = (new_id("entry"), new_id("entry"));
    let seeded_lo = Utc::now() - Duration::seconds(60);
    h.inner
        .upload_ok(
            &c.device,
            json!([running(1, &c.device, &ea, &a, 10_000, 60)]),
        )
        .await;
    h.inner
        .upload_ok(&phone, json!([running(1, &phone, &eb, &b, 10_000, 60)]))
        .await;

    let before = Utc::now();
    let seeded_hi = before - Duration::seconds(60);
    let answer = h
        .call(
            &h.token(&user),
            "start_timer",
            json!({"task_id": target, "mode": "only"}),
        )
        .await;
    let after = Utc::now();

    assert!(!answer.is_error, "{}", answer.text);
    let bounds = credit_bounds(10_000, seeded_lo, seeded_hi, before, after, 2);
    for (entry, title) in [(&ea, "Task A"), (&eb, "Task B")] {
        let row = h.inner.row("time_entries", entry).await.unwrap();
        assert_stopped(&row, before, after);
        let credited = row["duration_ms"].as_i64().unwrap();
        assert_within(credited, bounds, title);
        let listed = answer.json["stopped"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["task"] == title)
            .unwrap_or_else(|| panic!("{title} not listed: {}", answer.json))
            .clone();
        let minutes = (credited + 30_000) / 60_000;
        assert_eq!(listed["minutes"], minutes, "{listed}");
        assert_eq!(listed["hm"], format!("0:{minutes:02}"), "{listed}");
    }
    assert_eq!(answer.json["stopped"].as_array().unwrap().len(), 2);
    assert_eq!(open_entries_of(&h, &target).await.len(), 1);
    assert_eq!(open_count(&h, &user).await, 1);
}

#[tokio::test]
async fn split_starts_alongside() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let a = add_task(&h, &c, "Task A").await;
    let ea = new_id("entry");
    h.inner
        .upload_ok(
            &c.device,
            json!([running(1, &c.device, &ea, &a, 10_000, 60)]),
        )
        .await;
    let untouched = h.inner.row("time_entries", &ea).await.unwrap();

    let answer = h
        .call(
            &h.token(&user),
            "start_timer",
            json!({"task_id": c.open, "mode": "split"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(h.inner.row("time_entries", &ea).await.unwrap(), untouched);
    assert_eq!(open_entries_of(&h, &c.open).await.len(), 1);
    assert_eq!(answer.json["stopped"], json!([]));
    assert_eq!(open_count(&h, &user).await, 2);
}

/// Starts `c.open` with `args` while Task A runs on the desktop; how many
/// timers run afterwards.
async fn timers_after_start(args: Value) -> (ToolAnswer, i64) {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let a = add_task(&h, &c, "Task A").await;
    h.inner
        .upload_ok(
            &c.device,
            json!([running(1, &c.device, &new_id("entry"), &a, 10_000, 60)]),
        )
        .await;
    let mut args = args;
    args["task_id"] = json!(c.open);
    let answer = h.call(&h.token(&user), "start_timer", args).await;
    assert!(!answer.is_error, "{}", answer.text);
    let open = open_count(&h, &user).await;
    (answer, open)
}

#[tokio::test]
async fn without_a_mode_the_other_timers_keep_running() {
    let (answer, open) = timers_after_start(json!({})).await;
    assert_eq!(answer.json["stopped"], json!([]));
    assert_eq!(open, 2);
}

#[tokio::test]
async fn the_old_keep_others_running_flag_still_works() {
    let (stopping, open) = timers_after_start(json!({"keep_others_running": false})).await;
    assert_eq!(stopping.json["stopped"].as_array().unwrap().len(), 1);
    assert_eq!(open, 1);
    let (_, open) = timers_after_start(json!({"keep_others_running": true})).await;
    assert_eq!(open, 2);
}

#[tokio::test]
async fn mode_wins_over_the_old_flag() {
    let (_, open) = timers_after_start(json!({"mode": "only", "keep_others_running": true})).await;
    assert_eq!(open, 1);
}

#[tokio::test]
async fn an_unknown_mode_is_refused() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let answer = h
        .call(
            &h.token(&user),
            "start_timer",
            json!({"task_id": c.open, "mode": "parallel"}),
        )
        .await;
    assert!(answer.is_error, "{}", answer.text);
    assert_eq!(open_count(&h, &user).await, 0);
}

#[tokio::test]
async fn the_tool_offers_split_and_only_and_says_how_time_is_shared() {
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
    let tool = list["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "start_timer")
        .expect("start_timer is listed")
        .clone();
    let props = &tool["inputSchema"]["properties"];
    assert!(props.get("keep_others_running").is_none(), "{props}");
    let schema = tool["inputSchema"]["$defs"]["StartMode"].to_string();
    for value in ["\"split\"", "\"only\""] {
        assert!(schema.contains(value), "{value} missing: {schema}");
    }
    let says = tool["description"].as_str().unwrap();
    for words in [
        "30 minutes each",
        "\"add\"",
        "\"instead\"",
        "ask the user first",
    ] {
        assert!(says.contains(words), "{words} missing: {says}");
    }
}

#[tokio::test]
async fn starting_a_running_task_alongside_others_changes_nothing() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let b = add_task(&h, &c, "Task B").await;
    let (ea, eb) = (new_id("entry"), new_id("entry"));
    h.inner
        .upload_ok(
            &c.device,
            json!([
                running(1, &c.device, &ea, &c.open, 10_000, 60),
                running(2, &c.device, &eb, &b, 10_000, 60)
            ]),
        )
        .await;
    let a_before = h.inner.row("time_entries", &ea).await.unwrap();
    let b_before = h.inner.row("time_entries", &eb).await.unwrap();

    let answer = h
        .call(
            &h.token(&user),
            "start_timer",
            json!({"task_id": c.open, "mode": "split"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["already_running"], true, "{}", answer.text);
    assert_eq!(answer.json["stopped"], json!([]));
    assert_eq!(answer.json["break_ended"], false);
    let open = open_entries_of(&h, &c.open).await;
    assert_eq!(open.len(), 1, "{open:?}");
    assert_eq!(open[0], a_before);
    assert_eq!(h.inner.row("time_entries", &eb).await.unwrap(), b_before);
}

#[tokio::test]
async fn starting_a_running_task_opens_no_second_entry_but_stops_the_others() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let b = add_task(&h, &c, "Task B").await;
    let (ea, eb, pause) = (new_id("entry"), new_id("entry"), new_id("break"));
    let began = iso(Utc::now() - Duration::minutes(5));
    let seeded_lo = Utc::now() - Duration::seconds(60);
    h.inner
        .upload_ok(
            &c.device,
            json!([
                running(1, &c.device, &ea, &c.open, 10_000, 60),
                running(2, &c.device, &eb, &b, 10_000, 60),
                put(
                    3,
                    "breaks",
                    &pause,
                    json!({"start_time": began, "created_at": began, "updated_at": began})
                ),
            ]),
        )
        .await;
    let a_before = h.inner.row("time_entries", &ea).await.unwrap();

    let before = Utc::now();
    let seeded_hi = before - Duration::seconds(60);
    let answer = h
        .call(
            &h.token(&user),
            "start_timer",
            json!({"task_id": c.open, "mode": "only"}),
        )
        .await;
    let after = Utc::now();

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["already_running"], true, "{}", answer.text);
    assert_eq!(answer.json["started_at"], a_before["start_time"]);
    assert_eq!(answer.json["break_ended"], true);
    let open = open_entries_of(&h, &c.open).await;
    assert_eq!(open.len(), 1, "{open:?}");
    assert_eq!(open[0], a_before, "A keeps its entry, untouched");
    let row = h.inner.row("time_entries", &eb).await.unwrap();
    assert_stopped(&row, before, after);
    let credited = row["duration_ms"].as_i64().unwrap();
    // N was 2 before the start: B earned half of its last minute.
    assert_within(
        credited,
        credit_bounds(10_000, seeded_lo, seeded_hi, before, after, 2),
        "B",
    );
    let stopped = answer.json["stopped"].as_array().unwrap();
    assert_eq!(stopped.len(), 1, "{}", answer.text);
    assert_eq!(stopped[0]["task_id"], b);
    assert_eq!(stopped[0]["task"], "Task B");
    let pause_row = h.inner.row("breaks", &pause).await.unwrap();
    assert_between(pause_row["end_time"].as_str().unwrap(), before, after);
    assert_eq!(open_count(&h, &user).await, 1);
}

#[tokio::test]
async fn start_timer_ends_a_running_break_and_reopens_a_done_task() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let pause = new_id("break");
    let began = iso(Utc::now() - Duration::minutes(5));
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "breaks",
                &pause,
                json!({"start_time": began, "created_at": began, "updated_at": began})
            )]),
        )
        .await;

    let before = Utc::now();
    let answer = h
        .call(&h.token(&user), "start_timer", json!({"task_id": c.done}))
        .await;
    let after = Utc::now();

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["break_ended"], true);
    let row = h.inner.row("breaks", &pause).await.unwrap();
    let end = row["end_time"].as_str().expect("the break ended");
    assert_between(end, before, after);
    assert_eq!(row["updated_at"], end);
    assert_eq!(h.inner.row("tasks", &c.done).await.unwrap()["done"], 0);
    assert_eq!(open_entries_of(&h, &c.done).await.len(), 1);
}

#[tokio::test]
async fn a_break_that_starts_in_the_future_ends_one_millisecond_after_it_starts() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let pause = new_id("break");
    let start = Utc::now() + Duration::minutes(5);
    let began = iso(start);
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "breaks",
                &pause,
                json!({"start_time": began, "created_at": began, "updated_at": began})
            )]),
        )
        .await;

    let answer = h
        .call(&h.token(&user), "start_timer", json!({"task_id": c.open}))
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let row = h.inner.row("breaks", &pause).await.unwrap();
    assert_eq!(row["end_time"], iso(start + Duration::milliseconds(1)));
}

#[tokio::test]
async fn the_assistants_own_running_entries_are_banked_at_the_old_share_before_a_change() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let b = add_task(&h, &c, "Task B").await;
    let started = h
        .call(&token, "start_timer", json!({"task_id": c.open}))
        .await;
    assert!(!started.is_error, "{}", started.text);
    let ea = open_entries_of(&h, &c.open).await[0]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let beat = Utc::now() - Duration::seconds(60);
    sqlx::query("UPDATE time_entries SET heartbeat_at = $1 WHERE id = $2")
        .bind(iso(beat))
        .bind(&ea)
        .execute(&h.inner.pool)
        .await
        .unwrap();

    let before = Utc::now();
    let answer = h
        .call(
            &token,
            "start_timer",
            json!({"task_id": b, "mode": "split"}),
        )
        .await;
    let after = Utc::now();

    assert!(!answer.is_error, "{}", answer.text);
    let row = h.inner.row("time_entries", &ea).await.unwrap();
    assert_eq!(row["end_time"], Value::Null, "still running");
    assert_eq!(row["owner_device_id"], "ai-assistant");
    // N was 1 before the start: the full minute, not half of it.
    let bounds = credit_bounds(0, beat, beat, before, after, 1);
    assert_within(row["duration_ms"].as_i64().unwrap(), bounds, "A");
    let heartbeat = row["heartbeat_at"].as_str().unwrap();
    assert_between(heartbeat, before, after);
    assert_eq!(row["updated_at"], heartbeat);
}

#[tokio::test]
async fn stop_timer_stops_that_tasks_entries_on_any_device() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let b = add_task(&h, &c, "Task B").await;
    let (ea, eb) = (new_id("entry"), new_id("entry"));
    let seeded_lo = Utc::now() - Duration::seconds(60);
    h.inner
        .upload_ok(
            &c.device,
            json!([
                running(1, &c.device, &ea, &c.open, 10_000, 60),
                running(2, &c.device, &eb, &b, 10_000, 60)
            ]),
        )
        .await;
    let b_before = h.inner.row("time_entries", &eb).await.unwrap();

    let before = Utc::now();
    let seeded_hi = before - Duration::seconds(60);
    let answer = h
        .call(&h.token(&user), "stop_timer", json!({"task_id": c.open}))
        .await;
    let after = Utc::now();

    assert!(!answer.is_error, "{}", answer.text);
    let row = h.inner.row("time_entries", &ea).await.unwrap();
    assert_stopped(&row, before, after);
    let credited = row["duration_ms"].as_i64().unwrap();
    assert_within(
        credited,
        credit_bounds(10_000, seeded_lo, seeded_hi, before, after, 2),
        "A",
    );
    assert_eq!(h.inner.row("time_entries", &eb).await.unwrap(), b_before);
    let stopped = answer.json["stopped"].as_array().unwrap();
    assert_eq!(stopped.len(), 1, "{}", answer.text);
    assert_eq!(stopped[0]["task_id"], c.open);
    assert_eq!(stopped[0]["task"], "Write invoice");
    assert_eq!(stopped[0]["minutes"], (credited + 30_000) / 60_000);
}

#[tokio::test]
async fn stop_timer_with_a_note_replaces_the_entrys_note() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let started = h
        .call(
            &token,
            "start_timer",
            json!({"task_id": c.open, "note": "draft"}),
        )
        .await;
    assert!(!started.is_error, "{}", started.text);

    let answer = h
        .call(
            &token,
            "stop_timer",
            json!({"task_id": c.open, "note": "sent the invoice"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let entries = entries_of(&h, &c.open).await;
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["note"], "sent the invoice");
    assert!(!entries[0]["end_time"].is_null());
}

#[tokio::test]
async fn stop_timer_without_a_note_keeps_the_entrys_note() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    h.call(
        &token,
        "start_timer",
        json!({"task_id": c.open, "note": "draft"}),
    )
    .await;

    let answer = h
        .call(&token, "stop_timer", json!({"task_id": c.open}))
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(entries_of(&h, &c.open).await[0]["note"], "draft");
}

#[tokio::test]
async fn stop_timer_refuses_a_note_too_long_and_keeps_the_timer_running() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    h.call(&token, "start_timer", json!({"task_id": c.open}))
        .await;

    let answer = h
        .call(
            &token,
            "stop_timer",
            json!({"task_id": c.open, "note": "x".repeat(2_001)}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(answer.text, "The note must be at most 2000 characters.");
    assert_eq!(open_entries_of(&h, &c.open).await.len(), 1);
}

#[tokio::test]
async fn stop_timer_on_a_task_that_is_not_running_says_so() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;

    let answer = h
        .call(&h.token(&user), "stop_timer", json!({"task_id": c.open}))
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["stopped"], json!([]));
    assert!(answer.text.contains("not running"), "{}", answer.text);
}

#[tokio::test]
async fn stop_all_timers_stops_everything() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let (a, b) = (
        add_task(&h, &c, "Task A").await,
        add_task(&h, &c, "Task B").await,
    );
    let phone = h.inner.device(&user, "phone");
    h.inner
        .upload_ok(
            &c.device,
            json!([running(1, &c.device, &new_id("entry"), &a, 0, 30)]),
        )
        .await;
    h.inner
        .upload_ok(
            &phone,
            json!([running(1, &phone, &new_id("entry"), &b, 0, 30)]),
        )
        .await;
    let mine = h
        .call(
            &token,
            "start_timer",
            json!({"task_id": c.open, "mode": "split"}),
        )
        .await;
    assert!(!mine.is_error, "{}", mine.text);
    assert_eq!(open_count(&h, &user).await, 3);

    let before = Utc::now();
    let answer = h.call(&token, "stop_all_timers", json!({})).await;
    let after = Utc::now();

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(open_count(&h, &user).await, 0);
    assert_eq!(answer.json["stopped"].as_array().unwrap().len(), 3);
    for task in [&a, &b, &c.open] {
        for e in entries_of(&h, task).await {
            assert_stopped(&e, before, after);
        }
    }
}

#[tokio::test]
async fn get_running_timers_reports_credit_and_who_started_it() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let a = add_task(&h, &c, "Task A").await;
    let ea = new_id("entry");
    h.inner
        .upload_ok(
            &c.device,
            json!([running(1, &c.device, &ea, &a, 600_000, 0)]),
        )
        .await;
    let mine = h
        .call(
            &token,
            "start_timer",
            json!({"task_id": c.open, "mode": "split"}),
        )
        .await;
    assert!(!mine.is_error, "{}", mine.text);

    let answer = h.call(&token, "get_running_timers", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
    let list = answer.json["running"].as_array().expect("a running list");
    assert_eq!(list.len(), 2, "{}", answer.text);
    let device_row = h.inner.row("time_entries", &ea).await.unwrap();
    let by_task = |id: &str| {
        list.iter()
            .find(|r| r["task_id"] == id)
            .unwrap_or_else(|| panic!("{id} not listed: {}", answer.text))
            .clone()
    };
    let app = by_task(&a);
    assert_eq!(app["task"], "Task A");
    assert_eq!(app["project"], "Website");
    assert_eq!(app["started_at"], device_row["start_time"]);
    assert_eq!(app["started_by"], "app");
    assert_eq!(app["minutes"], 10, "banked 10 minutes, a few ms since");
    assert_eq!(app["hm"], "0:10");
    assert_eq!(app["seconds"], 600, "the same, in whole seconds");
    let ai = by_task(&c.open);
    assert_eq!(ai["task"], "Write invoice");
    assert_eq!(ai["project"], "Website");
    assert_eq!(
        ai["started_at"],
        open_entries_of(&h, &c.open).await[0]["start_time"]
    );
    assert_eq!(ai["started_by"], "ai_assistant");
    assert_eq!(ai["minutes"], 0);
}

#[tokio::test]
async fn set_task_done_stops_the_tasks_timer_first() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let ea = new_id("entry");
    h.inner
        .upload_ok(
            &c.device,
            json!([running(1, &c.device, &ea, &c.open, 5_000, 10)]),
        )
        .await;

    let before = Utc::now();
    let answer = h
        .call(
            &token,
            "set_task_done",
            json!({"task_id": c.open, "done": true}),
        )
        .await;
    let after = Utc::now();

    assert!(!answer.is_error, "{}", answer.text);
    assert_stopped(
        &h.inner.row("time_entries", &ea).await.unwrap(),
        before,
        after,
    );
    let task = h.inner.row("tasks", &c.open).await.unwrap();
    assert_eq!(task["done"], 1);
    let updated = task["updated_at"].as_str().unwrap();
    assert_between(updated, before, after);
    assert_eq!(answer.json["task"]["done"], true);
    assert_eq!(answer.json["stopped"].as_array().unwrap().len(), 1);

    let reopened = h
        .call(
            &token,
            "set_task_done",
            json!({"task_id": c.open, "done": false}),
        )
        .await;

    assert!(!reopened.is_error, "{}", reopened.text);
    assert_eq!(h.inner.row("tasks", &c.open).await.unwrap()["done"], 0);
    assert_eq!(reopened.json["task"]["done"], false);
    assert_eq!(reopened.json["stopped"], json!([]));
}

#[tokio::test]
async fn timer_tools_refuse_another_users_task() {
    let h = McpHarness::start().await;
    let (a, b) = (unique_user_id("mcp-a"), unique_user_id("mcp-b"));
    seed_catalog(&h, &a).await;
    let cb = seed_catalog(&h, &b).await;
    let eb = new_id("entry");
    h.inner
        .upload_ok(
            &cb.device,
            json!([running(1, &cb.device, &eb, &cb.open, 5_000, 10)]),
        )
        .await;
    let task_before = h.inner.row("tasks", &cb.open).await.unwrap();
    let done_before = h.inner.row("tasks", &cb.done).await.unwrap();
    let entry_before = h.inner.row("time_entries", &eb).await.unwrap();
    let token = h.token(&a);

    for (tool, args) in [
        ("start_timer", json!({"task_id": cb.open})),
        ("start_timer", json!({"task_id": cb.done})),
        ("stop_timer", json!({"task_id": cb.open})),
        ("set_task_done", json!({"task_id": cb.open, "done": true})),
        ("set_task_done", json!({"task_id": cb.done, "done": false})),
    ] {
        let answer = h.call(&token, tool, args).await;
        assert!(answer.is_error, "{tool}: {}", answer.text);
        assert_eq!(
            answer.text, "No task with that id in your account.",
            "{tool}"
        );
    }

    assert_eq!(h.inner.row("tasks", &cb.open).await.unwrap(), task_before);
    assert_eq!(h.inner.row("tasks", &cb.done).await.unwrap(), done_before);
    assert_eq!(
        h.inner.row("time_entries", &eb).await.unwrap(),
        entry_before
    );
    assert_eq!(open_count(&h, &a).await, 0);
}

/// Fires six `start_timer` calls at once, alternating `a` and `b`, and
/// returns every answer.
async fn six_starts_at_once(h: &McpHarness, token: &str, a: &str, b: &str) -> Vec<ToolAnswer> {
    let start = |task: &str| {
        h.call(
            token,
            "start_timer",
            json!({"task_id": task, "mode": "only"}),
        )
    };
    let (r1, r2, r3, r4, r5, r6) =
        tokio::join!(start(a), start(b), start(a), start(b), start(a), start(b));
    vec![r1, r2, r3, r4, r5, r6]
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parallel_starts_on_two_tasks_leave_exactly_one_timer_running() {
    // Claude can issue tool calls in parallel. With nothing running there is
    // no row to lock, so without a per-user lock two starts could both see an
    // empty running set and both open an entry.
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let other = add_task(&h, &c, "Second task").await;
    let token = h.token(&user);

    for round in 0..5 {
        let answers = six_starts_at_once(&h, &token, &c.open, &other).await;
        assert!(answers.iter().all(|a| !a.is_error), "round {round}");
        assert_eq!(open_count(&h, &user).await, 1, "round {round}");
        let stop = h.call(&token, "stop_all_timers", json!({})).await;
        assert!(!stop.is_error, "{}", stop.text);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parallel_starts_on_one_task_open_exactly_one_entry() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    for round in 0..5 {
        let answers = six_starts_at_once(&h, &token, &c.open, &c.open).await;
        assert!(answers.iter().all(|a| !a.is_error), "round {round}");
        assert_eq!(open_entries_of(&h, &c.open).await.len(), 1, "round {round}");
        let stop = h.call(&token, "stop_all_timers", json!({})).await;
        assert!(!stop.is_error, "{}", stop.text);
    }
}

#[tokio::test]
async fn a_timer_the_api_owns_reads_started_by_api() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let started = h
        .call(&token, "start_timer", json!({"task_id": c.open}))
        .await;
    assert!(!started.is_error, "{}", started.text);
    let entry = open_entries_of(&h, &c.open).await[0]["id"]
        .as_str()
        .expect("the running entry's id")
        .to_string();
    common::banker::hand_to_api(&h, "time_entries", &entry).await;

    let answer = h.call(&token, "get_running_timers", json!({})).await;

    assert_eq!(
        answer.json["running"][0]["started_by"], "api",
        "{}",
        answer.text
    );
}
