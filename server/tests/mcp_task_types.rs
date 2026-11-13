//! Task types through the assistant tools: `create_task` takes a type (or
//! the project's default), `list_tasks` shows it, and the timer and entry
//! tools refuse time on a to-do before writing anything.

mod common;

use common::mcp::{breaks_on, seed_catalog, Catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, put};
use serde_json::json;

const T: &str = "2026-10-01T08:00:00.000Z";
const NO_TIME: &str = "This task is a to-do and holds no time.";

/// A to-do task in the catalog's "Website" project.
async fn add_todo(h: &McpHarness, c: &Catalog, title: &str) -> String {
    let id = new_id("task");
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "tasks",
                &id,
                json!({"project_id": c.website, "title": title, "task_type": "todo", "created_at": T, "updated_at": T})
            )]),
        )
        .await;
    id
}

async fn type_of(h: &McpHarness, task_id: &str) -> String {
    sqlx::query_scalar("SELECT task_type FROM tasks WHERE id = $1")
        .bind(task_id)
        .fetch_one(&h.inner.pool)
        .await
        .expect("reading the task type")
}

#[tokio::test]
async fn create_task_uses_project_default() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let project = new_id("project");
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "projects",
                &project,
                json!({"workspace_id": c.device.workspace, "client_id": c.client, "name": "Checklist", "color": "#000", "default_task_type": "todo", "created_at": T, "updated_at": T})
            )]),
        )
        .await;
    let token = h.token(&user);

    let todo = h
        .call(
            &token,
            "create_task",
            json!({"project_id": project, "title": "A"}),
        )
        .await;
    let timed = h
        .call(
            &token,
            "create_task",
            json!({"project_id": c.website, "title": "B"}),
        )
        .await;

    assert!(!todo.is_error, "{}", todo.text);
    assert_eq!(
        type_of(&h, todo.json["task"]["id"].as_str().unwrap()).await,
        "todo"
    );
    assert_eq!(
        type_of(&h, timed.json["task"]["id"].as_str().unwrap()).await,
        "timed"
    );
}

#[tokio::test]
async fn create_task_explicit_type() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;

    let answer = h
        .call(
            &h.token(&user),
            "create_task",
            json!({"project_id": c.website, "title": "Buy milk", "task_type": "todo"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(
        type_of(&h, answer.json["task"]["id"].as_str().unwrap()).await,
        "todo"
    );
}

#[tokio::test]
async fn create_task_unknown_type_invalid() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;

    let answer = h
        .call(
            &h.token(&user),
            "create_task",
            json!({"project_id": c.website, "title": "Odd", "task_type": "later-kind"}),
        )
        .await;

    assert!(answer.is_error);
    assert!(answer.text.contains("timed, todo"), "{}", answer.text);
    let n: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE title = 'Odd' AND user_id = $1")
            .bind(&user)
            .fetch_one(&h.inner.pool)
            .await
            .unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn list_tasks_returns_task_type() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let todo = add_todo(&h, &c, "Checklist item").await;

    let answer = h.call(&h.token(&user), "list_tasks", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
    let tasks = answer.json.as_array().unwrap();
    let type_for = |id: &str| tasks.iter().find(|t| t["id"] == id).unwrap()["task_type"].clone();
    assert_eq!(type_for(&todo), "todo");
    assert_eq!(type_for(&c.open), "timed");
}

#[tokio::test]
async fn list_tasks_filters_by_task_type() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let todo = add_todo(&h, &c, "Send the invoice").await;
    let token = h.token(&user);
    let ids = |answer: &common::mcp::ToolAnswer| -> Vec<String> {
        answer
            .json
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["id"].as_str().unwrap().to_string())
            .collect()
    };

    let todos = h
        .call(&token, "list_tasks", json!({"task_type": "todo"}))
        .await;
    assert!(!todos.is_error, "{}", todos.text);
    assert_eq!(ids(&todos), vec![todo.clone()]);

    let timed = h
        .call(&token, "list_tasks", json!({"task_type": "timed"}))
        .await;
    assert!(!timed.is_error, "{}", timed.text);
    assert!(ids(&timed).contains(&c.open));
    assert!(!ids(&timed).contains(&todo));

    let bad = h
        .call(&token, "list_tasks", json!({"task_type": "later-kind"}))
        .await;
    assert!(bad.is_error);
    assert_eq!(bad.text, "task_type must be timed or todo.");
}

#[tokio::test]
async fn start_timer_on_todo_refused_with_message() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let todo = add_todo(&h, &c, "Checklist item").await;

    let answer = h
        .call(&h.token(&user), "start_timer", json!({"task_id": todo}))
        .await;

    assert!(answer.is_error);
    assert_eq!(answer.text, NO_TIME);
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM time_entries WHERE task_id = $1")
        .bind(&todo)
        .fetch_one(&h.inner.pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn add_time_entry_on_todo_refused() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let todo = add_todo(&h, &c, "Checklist item").await;

    let answer = h
        .call(
            &h.token(&user),
            "add_time_entry",
            json!({"task_id": todo, "start": "2026-10-05T07:00:00.000Z", "duration_minutes": 30, "timezone": "UTC"}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(answer.text, NO_TIME);
}

#[tokio::test]
async fn update_time_entry_onto_todo_refused() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let todo = add_todo(&h, &c, "Checklist item").await;
    let entry = new_id("entry");
    h.inner
        .upload_ok(
            &c.device,
            json!([put(
                1,
                "time_entries",
                &entry,
                json!({"task_id": c.open, "start_time": "2026-10-05T07:00:00.000Z", "end_time": "2026-10-05T08:00:00.000Z", "duration_ms": 3_600_000, "created_at": T, "updated_at": T})
            )]),
        )
        .await;

    let answer = h
        .call(
            &h.token(&user),
            "update_time_entry",
            json!({"entry_id": entry, "task_id": todo, "timezone": "UTC"}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(answer.text, NO_TIME);
    let row = h.inner.row("time_entries", &entry).await.unwrap();
    assert_eq!(row["task_id"], c.open);
}

#[tokio::test]
async fn end_break_skips_a_todo_entry_and_resumes_the_timed_one() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    breaks_on(&h, &c).await;
    let todo = add_todo(&h, &c, "Checklist item").await;
    // An entry left on a to-do by an old app: the upload path would refuse it.
    let (timed_entry, todo_entry) = (new_id("entry"), new_id("entry"));
    let beat = chrono::Utc::now()
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string();
    for (entry, task) in [(&timed_entry, &c.open), (&todo_entry, &todo)] {
        sqlx::query(
            "INSERT INTO time_entries (id, task_id, start_time, created_at, updated_at, owner_device_id, heartbeat_at, user_id) \
             VALUES ($1, $2, $3, $3, $3, $4, $3, $5)",
        )
        .bind(entry)
        .bind(task)
        .bind(&beat)
        .bind(&c.device.device_id)
        .bind(&user)
        .execute(&h.inner.pool)
        .await
        .unwrap();
    }
    let token = h.token(&user);
    let started = h.call(&token, "start_break", json!({})).await;
    assert!(!started.is_error, "{}", started.text);

    let ended = h.call(&token, "end_break", json!({})).await;

    assert!(!ended.is_error, "{}", ended.text);
    let resumed: Vec<&str> = ended.json["resumed"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["task_id"].as_str().unwrap())
        .collect();
    assert_eq!(resumed, vec![c.open.as_str()]);
    let running: Vec<String> = sqlx::query_scalar(
        "SELECT task_id FROM time_entries WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL",
    )
    .bind(&user)
    .fetch_all(&h.inner.pool)
    .await
    .unwrap();
    assert_eq!(running, vec![c.open.clone()]);
}
