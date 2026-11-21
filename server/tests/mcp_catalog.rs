//! The catalog tools: a task's details and notes, tags, clients and
//! projects. Their writes are the rows the app writes, through the upload
//! path as the assistant pseudo-device.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::new_id;
use serde_json::json;

#[tokio::test]
async fn set_task_notes_replaces_and_clears_the_notes() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-notes");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let set = h
        .call(
            &token,
            "set_task_notes",
            json!({"task_id": c.open, "notes": "Send it by Friday."}),
        )
        .await;
    assert!(!set.is_error, "{}", set.text);
    assert_eq!(set.json["task"]["notes"], "Send it by Friday.");
    assert_eq!(set.json["task"]["title"], "Write invoice");
    let row = h.inner.row("tasks", &c.open).await.unwrap();
    assert_eq!(row["notes"], "Send it by Friday.");
    let log = h.inner.log("tasks", &c.open).await;
    assert_eq!(log.last().unwrap()["device_id"], "ai-assistant");

    let read = h.call(&token, "get_task", json!({"task_id": c.open})).await;
    assert!(!read.is_error, "{}", read.text);
    assert_eq!(read.json["task"]["id"], c.open);
    assert_eq!(read.json["task"]["notes"], "Send it by Friday.");
    assert_eq!(read.json["task"]["project"], "Website");
    assert!(read.json["task"]["tracked_hm"].is_string(), "{}", read.json);

    let cleared = h
        .call(
            &token,
            "set_task_notes",
            json!({"task_id": c.open, "notes": ""}),
        )
        .await;
    assert!(!cleared.is_error, "{}", cleared.text);
    assert_eq!(h.inner.row("tasks", &c.open).await.unwrap()["notes"], "");
}

#[tokio::test]
async fn set_task_notes_refuses_too_long_notes_and_others_tasks() {
    let h = McpHarness::start().await;
    let (a, b) = (unique_user_id("mcp-notes-a"), unique_user_id("mcp-notes-b"));
    let mine = seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;
    let token = h.token(&a);

    let long = h
        .call(
            &token,
            "set_task_notes",
            json!({"task_id": mine.open, "notes": "x".repeat(10_001)}),
        )
        .await;
    assert!(long.is_error);
    assert_eq!(long.text, "The notes must be at most 10000 characters.");

    let other = h
        .call(
            &token,
            "set_task_notes",
            json!({"task_id": theirs.open, "notes": "mine"}),
        )
        .await;
    assert!(other.is_error);
    assert_eq!(other.text, "No task with that id in your account.");
    assert_eq!(
        h.inner.row("tasks", &theirs.open).await.unwrap()["notes"],
        ""
    );
}

#[tokio::test]
async fn get_task_refuses_a_missing_or_deleted_task() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-get-task");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    for id in [new_id("task"), c.in_gone.clone()] {
        let answer = h.call(&token, "get_task", json!({"task_id": id})).await;
        assert!(answer.is_error, "{id}");
        assert_eq!(answer.text, "No task with that id in your account.");
    }
}
