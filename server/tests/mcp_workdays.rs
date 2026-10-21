//! `set_working_day`, and the hints every tool carries.

mod common;

use chrono::Utc;
use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use serde_json::{json, Value};

async fn rows_of(h: &McpHarness, user: &str, day: &str) -> Vec<i64> {
    sqlx::query_scalar(
        "SELECT working FROM working_days WHERE user_id = $1 AND day = $2 AND deleted_at IS NULL",
    )
    .bind(user)
    .bind(day)
    .fetch_all(&h.inner.pool)
    .await
    .expect("reading working days back")
}

#[tokio::test]
async fn switching_a_day_writes_one_row_and_reuses_it() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-days");
    let token = h.token(&user);
    let friday = "2026-10-16";

    let off = h
        .call(
            &token,
            "set_working_day",
            json!({"date": friday, "working": false}),
        )
        .await;
    let again = h
        .call(
            &token,
            "set_working_day",
            json!({"date": friday, "working": false}),
        )
        .await;
    assert_eq!(rows_of(&h, &user, friday).await, [0]);
    let back = h
        .call(
            &token,
            "set_working_day",
            json!({"date": friday, "working": true}),
        )
        .await;

    assert!(!off.is_error, "{}", off.text);
    assert_eq!(
        off.json,
        json!({"date": friday, "working": false, "changed": true})
    );
    assert_eq!(again.json["changed"], false);
    assert_eq!(back.json["changed"], true);
    assert_eq!(
        rows_of(&h, &user, friday).await,
        [1],
        "the same row, switched back"
    );
}

#[tokio::test]
async fn a_weekend_day_can_become_a_working_day() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-days");

    let answer = h
        .call(
            &h.token(&user),
            "set_working_day",
            json!({"date": "2026-10-17", "working": true}),
        )
        .await;

    assert_eq!(answer.json["changed"], true);
    assert_eq!(rows_of(&h, &user, "2026-10-17").await, [1]);
}

#[tokio::test]
async fn a_day_off_today_shows_in_the_goal_progress() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-days");
    seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let today = Utc::now().date_naive().to_string();

    h.call(
        &token,
        "set_working_day",
        json!({"date": today, "working": false}),
    )
    .await;
    let progress = h
        .call(&token, "get_goal_progress", json!({"timezone": "UTC"}))
        .await;

    assert_eq!(progress.json["today_is_working_day"], false);
}

#[tokio::test]
async fn a_malformed_date_is_refused() {
    let h = McpHarness::start().await;
    let answer = h
        .call(
            &h.token(&unique_user_id("mcp-days")),
            "set_working_day",
            json!({"date": "16.10.2026", "working": false}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(
        answer.text,
        "date must be a date written YYYY-MM-DD, e.g. 2026-10-05."
    );
}

#[tokio::test]
async fn reads_are_marked_read_only_and_only_deleting_an_entry_is_destructive() {
    let h = McpHarness::start().await;
    let token = h.token(&unique_user_id("mcp-hints"));
    let list: Value = h
        .rpc(
            Some(&token),
            json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}),
        )
        .await
        .json()
        .await
        .unwrap();
    let tools = list["result"]["tools"].as_array().unwrap();
    let hint = |name: &str, key: &str| {
        tools
            .iter()
            .find(|t| t["name"] == name)
            .unwrap_or_else(|| panic!("no {name}"))["annotations"][key]
            .clone()
    };

    for read in [
        "list_clients",
        "list_projects",
        "list_tasks",
        "get_running_timers",
        "get_time_totals",
        "get_goal_progress",
        "get_day_log",
        "get_earnings",
    ] {
        assert_eq!(hint(read, "readOnlyHint"), true, "{read}");
    }
    for write in [
        "create_task",
        "start_timer",
        "stop_timer",
        "set_working_day",
        "start_break",
        "end_break",
        "add_time_entry",
        "update_time_entry",
        "delete_time_entry",
    ] {
        assert_eq!(hint(write, "readOnlyHint"), false, "{write}");
    }
    for tool in tools {
        // clients ask before a destructive call: only a delete is one
        let destructive = tool["name"] == "delete_time_entry";
        assert_eq!(
            tool["annotations"]["destructiveHint"] == true,
            destructive,
            "{}",
            tool["name"]
        );
        assert_eq!(
            tool["annotations"]["openWorldHint"], false,
            "{}",
            tool["name"]
        );
    }
}
