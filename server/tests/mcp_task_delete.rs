//! `delete_task`: a task or to-do deleted for good, through the app's own
//! delete op, so its issue link goes and its subtasks move up. A task that
//! holds tracked time or a running timer is refused, and its rows stay.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, put};
use serde_json::{json, Value};

#[tokio::test]
async fn a_todo_is_deleted_with_its_link_and_its_subtasks_move_up() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let created = h
        .call(
            &token,
            "create_task",
            json!({"project_id": c.website, "title": "Buy nappies", "task_type": "todo",
                   "link": {"source": "github", "external_id": "acme/site#7"}}),
        )
        .await;
    assert!(!created.is_error, "{}", created.text);
    let id = created.json["task"]["id"].as_str().unwrap().to_string();
    let child = new_id("task");
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "tasks",
                &child,
                json!({"project_id": c.website, "parent_id": id,
                "title": "Pick a brand", "task_type": "todo", "created_at": t, "updated_at": t})
            )]),
        )
        .await;

    let answer = h.call(&token, "delete_task", json!({"task_id": id})).await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(
        answer.json,
        json!({"deleted": {"id": id, "title": "Buy nappies", "project_id": c.website,
                           "project": "Website", "task_type": "todo"}})
    );
    assert!(
        h.inner.row("tasks", &id).await.is_none(),
        "the task is gone"
    );
    let links: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM task_links WHERE task_id = $1")
        .bind(&id)
        .fetch_one(&h.inner.pool)
        .await
        .unwrap();
    assert_eq!(links, 0, "its issue link went with it");
    let moved = h.inner.row("tasks", &child).await.expect("the subtask");
    assert_eq!(moved["parent_id"], Value::Null, "the subtask moved up");
    assert_eq!(moved["deleted_at"], Value::Null, "and is still there");

    let again = h.call(&token, "delete_task", json!({"task_id": id})).await;
    assert!(
        again.is_error,
        "a deleted task is not found: {}",
        again.text
    );
}

#[tokio::test]
async fn a_task_that_holds_tracked_time_is_refused_and_kept() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let entry = new_id("entry");
    let (start, end) = ("2026-10-02T08:00:00.000Z", "2026-10-02T09:05:00.000Z");
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "time_entries",
                &entry,
                json!({"task_id": c.open,
                "start_time": start, "end_time": end, "duration_ms": 3_900_000,
                "created_at": end, "updated_at": end})
            )]),
        )
        .await;

    let answer = h
        .call(&h.token(&user), "delete_task", json!({"task_id": c.open}))
        .await;

    assert!(answer.is_error, "{}", answer.text);
    assert!(answer.text.contains("1:05"), "{}", answer.text);
    assert!(h.inner.row("tasks", &c.open).await.is_some());
    assert!(h.inner.row("time_entries", &entry).await.is_some());
}

#[tokio::test]
async fn a_task_with_a_running_timer_is_refused() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let started = h
        .call(&token, "start_timer", json!({"task_id": c.open}))
        .await;
    assert!(!started.is_error, "{}", started.text);

    let answer = h
        .call(&token, "delete_task", json!({"task_id": c.open}))
        .await;

    assert!(answer.is_error, "{}", answer.text);
    assert!(answer.text.contains("running"), "{}", answer.text);
    assert!(h.inner.row("tasks", &c.open).await.is_some());
}

#[tokio::test]
async fn another_users_task_is_not_found_and_kept() {
    let h = McpHarness::start().await;
    let (owner, other) = (unique_user_id("mcp"), unique_user_id("mcp"));
    let c = seed_catalog(&h, &owner).await;

    let answer = h
        .call(&h.token(&other), "delete_task", json!({"task_id": c.done}))
        .await;

    assert!(answer.is_error, "{}", answer.text);
    assert!(h.inner.row("tasks", &c.done).await.is_some());
}
