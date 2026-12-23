//! `set_working_day`, and the hints every tool carries.

mod common;

use chrono::Utc;
use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, put};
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
        json!({"date": friday, "working": false, "minutes": null, "changed": true})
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

async fn minutes_of(h: &McpHarness, user: &str, day: &str) -> Vec<Option<i64>> {
    sqlx::query_scalar(
        "SELECT minutes FROM working_days WHERE user_id = $1 AND day = $2 AND deleted_at IS NULL",
    )
    .bind(user)
    .bind(day)
    .fetch_all(&h.inner.pool)
    .await
    .expect("reading own times back")
}

#[tokio::test]
async fn a_working_day_keeps_its_own_time_until_switched_without_one() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-days");
    let token = h.token(&user);
    let tuesday = "2026-10-13";
    let call = |args: Value| {
        let (h, token) = (&h, &token);
        async move { h.call(token, "set_working_day", args).await }
    };

    let set = call(json!({"date": tuesday, "working": true, "minutes": 240})).await;
    let same = call(json!({"date": tuesday, "working": true, "minutes": 240})).await;
    assert_eq!(minutes_of(&h, &user, tuesday).await, [Some(240)]);
    let plain = call(json!({"date": tuesday, "working": true})).await;

    assert!(!set.is_error, "{}", set.text);
    assert_eq!(
        set.json,
        json!({"date": tuesday, "working": true, "minutes": 240, "changed": true})
    );
    assert_eq!(same.json["changed"], false);
    assert_eq!(plain.json["changed"], true);
    assert_eq!(
        minutes_of(&h, &user, tuesday).await,
        [None],
        "the same row, own time gone"
    );
}

#[tokio::test]
async fn an_own_time_needs_a_working_day_and_fits_in_one() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-days");
    let token = h.token(&user);
    for (args, sentence) in [
        (
            json!({"date": "2026-10-13", "working": false, "minutes": 60}),
            "minutes needs working: true; a day off has no own time.",
        ),
        (
            json!({"date": "2026-10-13", "working": true, "minutes": 0}),
            "minutes must be a whole number from 1 to 1440.",
        ),
        (
            json!({"date": "2026-10-13", "working": true, "minutes": 1441}),
            "minutes must be a whole number from 1 to 1440.",
        ),
    ] {
        let answer = h.call(&token, "set_working_day", args).await;
        assert!(answer.is_error);
        assert_eq!(answer.text, sentence);
    }
    assert!(minutes_of(&h, &user, "2026-10-13").await.is_empty());
}

#[tokio::test]
async fn todays_own_time_is_todays_share_in_the_goal_progress() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-days");
    let c = seed_catalog(&h, &user).await;
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "client_goals",
                &new_id("goal"),
                json!({"client_id": c.client, "label": "", "minutes": 6000,
                       "created_at": t, "updated_at": t})
            )]),
        )
        .await;
    let token = h.token(&user);
    let today = Utc::now().date_naive().to_string();

    h.call(
        &token,
        "set_working_day",
        json!({"date": today, "working": true, "minutes": 150}),
    )
    .await;
    let progress = h
        .call(&token, "get_goal_progress", json!({"timezone": "UTC"}))
        .await;

    assert_eq!(progress.json["today_is_working_day"], true);
    let goals: Vec<&Value> = progress.json["clients"]
        .as_array()
        .expect("clients")
        .iter()
        .flat_map(|c| c["goals"].as_array().expect("goals"))
        .collect();
    assert_eq!(goals.len(), 1, "{}", progress.text);
    assert_eq!(goals[0]["today_share_minutes"], 150);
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
async fn reads_are_read_only_and_only_additive_writes_are_not_destructive() {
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
        "get_task",
        "list_workspaces",
        "list_tags",
        "list_notes",
        "get_note",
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
        "delete_task",
        "set_due_date",
        "set_task_notes",
        "create_tag",
        "tag_task",
        "untag_task",
        "create_client",
        "update_client",
        "create_project",
        "update_project",
        "create_note",
        "update_note",
        "append_to_note",
        "keep_timers",
        "delete_note",
    ] {
        assert_eq!(hint(write, "readOnlyHint"), false, "{write}");
    }
    for tool in tools {
        // a write that removes, overwrites or stops what is there is
        // destructive, though it can be undone (OpenAI's plugin rules)
        let destructive = matches!(
            tool["name"].as_str(),
            Some(
                "delete_time_entry"
                    | "delete_task"
                    | "rename_task"
                    | "set_task_notes"
                    | "set_due_date"
                    | "set_task_done"
                    | "update_time_entry"
                    | "update_client"
                    | "update_project"
                    | "update_note"
                    | "delete_note"
                    | "set_working_day"
                    | "untag_task"
                    | "stop_timer"
                    | "stop_all_timers"
                    | "start_break"
            )
        );
        // every hint is a stated boolean: a missing one means "destructive"
        // to clients, and OpenAI refuses a tool without all three
        assert_eq!(
            tool["annotations"]["destructiveHint"],
            json!(destructive),
            "{}",
            tool["name"]
        );
        assert!(
            tool["annotations"]["readOnlyHint"].is_boolean(),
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
