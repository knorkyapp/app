//! `create_task` and `rename_task`: the rows they write are the rows the
//! app writes, through the upload path as the assistant pseudo-device.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, put};
use serde_json::{json, Value};

/// `YYYY-MM-DDTHH:MM:SS.mmmZ`, exactly.
fn is_app_timestamp(s: &str) -> bool {
    let b = s.as_bytes();
    let digits = [0, 1, 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18, 20, 21, 22];
    let fixed = [
        (4, b'-'),
        (7, b'-'),
        (10, b'T'),
        (13, b':'),
        (16, b':'),
        (19, b'.'),
        (23, b'Z'),
    ];
    b.len() == 24
        && digits.iter().all(|&i| b[i].is_ascii_digit())
        && fixed.iter().all(|&(i, c)| b[i] == c)
}

/// How many task rows, of any user, carry `title`.
async fn tasks_titled(h: &McpHarness, title: &str) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE title = $1")
        .bind(title)
        .fetch_one(&h.inner.pool)
        .await
        .expect("counting tasks by title")
}

#[tokio::test]
async fn create_task_writes_the_row_the_app_writes() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let (project, sibling) = (new_id("project"), new_id("task"));
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(1, "projects", &project, json!({"workspace_id": c.device.workspace, "client_id": c.client, "name": "Rated", "color": "#000", "hourly_rate_cents": 9000, "created_at": t, "updated_at": t})),
                put(2, "tasks", &sibling, json!({"project_id": project, "title": "Sibling", "sort_order": 5, "created_at": t, "updated_at": t})),
            ]),
        )
        .await;

    let answer = h
        .call(
            &h.token(&user),
            "create_task",
            json!({"project_id": project, "title": "  New thing  ", "notes": "n"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let id = answer.json["task"]["id"].as_str().expect("a task id");
    assert_eq!(
        answer.json,
        json!({"task": {"id": id, "number": 2, "title": "New thing", "project_id": project, "project": "Rated", "done": false, "due_date": null}})
    );
    let row = h.inner.row("tasks", id).await.expect("the new task");
    assert_eq!(row["title"], "New thing");
    assert_eq!(row["notes"], "n");
    assert_eq!(row["done"], 0);
    assert_eq!(row["billable"], 1);
    assert_eq!(row["estimate_minutes"], Value::Null);
    assert_eq!(row["parent_id"], Value::Null);
    assert_eq!(row["deleted_at"], Value::Null);
    assert_eq!(row["sort_order"], 4);
    assert_eq!(row["hourly_rate_cents"], 9000);
    assert_eq!(row["user_id"], user);
    assert_eq!(row["created_at"], row["updated_at"]);
    let created = row["created_at"].as_str().unwrap();
    assert!(is_app_timestamp(created), "{created}");
    let log = h.inner.log("tasks", id).await;
    assert_eq!(log.len(), 1, "{log:?}");
    assert_eq!(log[0]["status"], "applied");
    assert_eq!(log[0]["device_id"], "ai-assistant");
    let client_id = log[0]["client_id"].as_str().unwrap();
    assert!(client_id.starts_with("ai-assistant:"), "{client_id}");
}

#[tokio::test]
async fn create_task_without_notes_writes_empty_notes_and_lands_on_top() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;

    let answer = h
        .call(
            &h.token(&user),
            "create_task",
            json!({"project_id": c.website, "title": "Plain"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let id = answer.json["task"]["id"].as_str().unwrap();
    let row = h.inner.row("tasks", id).await.unwrap();
    assert_eq!(row["notes"], "");
    // The seeded tasks sit at the default 0, the deleted one included.
    assert_eq!(row["sort_order"], -1);
    assert_eq!(row["hourly_rate_cents"], Value::Null);
}

#[tokio::test]
async fn create_task_snapshots_the_clients_rate_when_the_project_has_none() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let (client, project) = (new_id("client"), new_id("project"));
    let t = "2026-10-01T08:00:00.000Z";
    let ws = &c.device.workspace;
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(1, "clients", &client, json!({"workspace_id": ws, "name": "Rated client", "color": "#000", "hourly_rate_cents": 7000, "created_at": t, "updated_at": t})),
                put(2, "projects", &project, json!({"workspace_id": ws, "client_id": client, "name": "Unrated", "color": "#000", "created_at": t, "updated_at": t})),
            ]),
        )
        .await;

    let answer = h
        .call(
            &h.token(&user),
            "create_task",
            json!({"project_id": project, "title": "Billed"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let id = answer.json["task"]["id"].as_str().unwrap();
    let row = h.inner.row("tasks", id).await.unwrap();
    assert_eq!(row["hourly_rate_cents"], 7000);
    assert_eq!(row["sort_order"], 0);
}

#[tokio::test]
async fn create_task_refuses_archived_deleted_and_foreign_projects() {
    let h = McpHarness::start().await;
    let (a, b) = (unique_user_id("mcp-a"), unique_user_id("mcp-b"));
    let mine = seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;
    let token = h.token(&a);

    let cases = [
        (
            &mine.archived,
            "That project is archived; unarchive it in the app first.",
        ),
        (&mine.gone, "No project with that id in your account."),
        (&theirs.website, "No project with that id in your account."),
    ];
    for (project, sentence) in cases {
        let title = new_id("refused");
        let answer = h
            .call(
                &token,
                "create_task",
                json!({"project_id": project, "title": title}),
            )
            .await;
        assert!(answer.is_error, "{project}: {}", answer.text);
        assert_eq!(answer.text, sentence);
        assert_eq!(tasks_titled(&h, &title).await, 0);
    }
}

#[tokio::test]
async fn create_task_refuses_an_empty_or_overlong_title() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let before = h.inner.log_count(&user).await;

    for title in ["   ".to_string(), "x".repeat(501)] {
        let answer = h
            .call(
                &token,
                "create_task",
                json!({"project_id": c.website, "title": title}),
            )
            .await;
        assert!(answer.is_error, "{}", answer.text);
        assert_eq!(answer.text, "The title must be 1–500 characters.");
    }
    assert_eq!(h.inner.log_count(&user).await, before);
}

#[tokio::test]
async fn create_task_caps_notes_at_ten_thousand_characters() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    let before = h.inner.log_count(&user).await;
    // Unique titles: the count below reads every user's tasks.
    let (too_long, fits) = (format!("Too long {user}"), format!("Just fits {user}"));

    let over = h
        .call(
            &token,
            "create_task",
            json!({"project_id": c.website, "title": too_long, "notes": "x".repeat(10_001)}),
        )
        .await;
    assert!(over.is_error, "{}", over.text);
    assert_eq!(over.text, "The notes must be at most 10000 characters.");
    assert_eq!(tasks_titled(&h, &too_long).await, 0);
    assert_eq!(h.inner.log_count(&user).await, before);

    // Counted in characters, not bytes: 10 000 two-byte characters fit.
    let at_limit = h
        .call(
            &token,
            "create_task",
            json!({"project_id": c.website, "title": fits, "notes": "é".repeat(10_000)}),
        )
        .await;
    assert!(!at_limit.is_error, "{}", at_limit.text);
    assert_eq!(tasks_titled(&h, &fits).await, 1);
}

#[tokio::test]
async fn rename_task_changes_only_the_title() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let before = h.inner.row("tasks", &c.open).await.unwrap();

    let answer = h
        .call(
            &h.token(&user),
            "rename_task",
            json!({"task_id": c.open, "title": " Send invoice "}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(
        answer.json,
        json!({"task": {"id": c.open, "title": "Send invoice", "done": false, "due_date": null}})
    );
    let after = h.inner.row("tasks", &c.open).await.unwrap();
    assert_eq!(after["title"], "Send invoice");
    for unchanged in ["notes", "done", "sort_order", "project_id", "created_at"] {
        assert_eq!(after[unchanged], before[unchanged], "{unchanged}");
    }
    assert_ne!(after["updated_at"], before["updated_at"]);
    let log = h.inner.log("tasks", &c.open).await;
    let last = log.last().unwrap();
    assert_eq!(last["status"], "applied");
    assert_eq!(last["device_id"], "ai-assistant");
    assert_eq!(last["previous"]["title"], "Write invoice");
}

#[tokio::test]
async fn rename_task_refuses_another_users_task() {
    let h = McpHarness::start().await;
    let (a, b) = (unique_user_id("mcp-a"), unique_user_id("mcp-b"));
    seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;

    let answer = h
        .call(
            &h.token(&a),
            "rename_task",
            json!({"task_id": theirs.open, "title": "Mine now"}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(answer.text, "No task with that id in your account.");
    let row = h.inner.row("tasks", &theirs.open).await.unwrap();
    assert_eq!(row["title"], "Write invoice");
}

#[tokio::test]
async fn rename_task_refuses_an_empty_title_and_a_missing_task() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let empty = h
        .call(
            &token,
            "rename_task",
            json!({"task_id": c.open, "title": "  "}),
        )
        .await;
    let missing = h
        .call(
            &token,
            "rename_task",
            json!({"task_id": new_id("task"), "title": "Anything"}),
        )
        .await;

    assert!(empty.is_error);
    assert_eq!(empty.text, "The title must be 1–500 characters.");
    assert!(missing.is_error);
    assert_eq!(missing.text, "No task with that id in your account.");
    let row = h.inner.row("tasks", &c.open).await.unwrap();
    assert_eq!(row["title"], "Write invoice");
}

/// A project with three tasks A, B, C uploaded in order; the server numbers
/// them 1, 2, 3.
async fn numbered_project(h: &McpHarness, user: &str) -> (String, [String; 3]) {
    let c = seed_catalog(h, user).await;
    let project = new_id("project");
    let ids = [new_id("task"), new_id("task"), new_id("task")];
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(1, "projects", &project, json!({"workspace_id": c.device.workspace, "client_id": c.client, "name": "Numbered", "color": "#000", "created_at": t, "updated_at": t})),
                put(2, "tasks", &ids[0], json!({"project_id": project, "title": "A", "created_at": t, "updated_at": t})),
                put(3, "tasks", &ids[1], json!({"project_id": project, "title": "B", "created_at": t, "updated_at": t})),
                put(4, "tasks", &ids[2], json!({"project_id": project, "title": "C", "created_at": t, "updated_at": t})),
            ]),
        )
        .await;
    (project, ids)
}

#[tokio::test]
async fn list_tasks_finds_a_task_by_number() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let (project, ids) = numbered_project(&h, &user).await;

    let answer = h
        .call(
            &h.token(&user),
            "list_tasks",
            json!({"project_id": project, "number": 2}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let rows = answer.json.as_array().expect("a list");
    assert_eq!(rows.len(), 1, "{}", answer.text);
    assert_eq!(rows[0]["id"], json!(ids[1]));
    assert_eq!(rows[0]["number"], json!(2));
}

#[tokio::test]
async fn list_tasks_finds_a_done_task_by_number_without_a_status() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let (project, ids) = numbered_project(&h, &user).await;
    let token = h.token(&user);
    let done = h
        .call(
            &token,
            "set_task_done",
            json!({"task_id": ids[1], "done": true}),
        )
        .await;
    assert!(!done.is_error, "{}", done.text);

    let found = h
        .call(
            &token,
            "list_tasks",
            json!({"project_id": project, "number": 2}),
        )
        .await;
    let open_only = h
        .call(
            &token,
            "list_tasks",
            json!({"project_id": project, "number": 2, "status": "open"}),
        )
        .await;

    let rows = found.json.as_array().expect("a list");
    assert_eq!(rows.len(), 1, "{}", found.text);
    assert_eq!(rows[0]["id"], json!(ids[1]));
    assert_eq!(rows[0]["done"], json!(true));
    let rows = open_only.json.as_array().expect("a list");
    assert!(rows.is_empty(), "{}", open_only.text);
}

#[tokio::test]
async fn list_tasks_number_needs_a_project() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");

    let answer = h
        .call(&h.token(&user), "list_tasks", json!({"number": 2}))
        .await;

    assert!(answer.is_error, "{}", answer.text);
    assert!(answer.text.contains("project_id"), "{}", answer.text);
}

#[tokio::test]
async fn task_results_carry_number() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let (project, ids) = numbered_project(&h, &user).await;
    let token = h.token(&user);

    let one = h.call(&token, "get_task", json!({"task_id": ids[2]})).await;
    assert_eq!(one.json["task"]["number"], json!(3), "{}", one.text);

    let list = h
        .call(&token, "list_tasks", json!({"project_id": project}))
        .await;
    let mut numbers: Vec<i64> = list
        .json
        .as_array()
        .expect("a list")
        .iter()
        .map(|t| t["number"].as_i64().expect("a number"))
        .collect();
    numbers.sort();
    assert_eq!(numbers, vec![1, 2, 3]);
}

#[tokio::test]
async fn create_task_answers_with_number() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let (project, _) = numbered_project(&h, &user).await;
    let token = h.token(&user);

    let answer = h
        .call(
            &token,
            "create_task",
            json!({"project_id": project, "title": "Fourth"}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["task"]["number"], json!(4), "{}", answer.text);
}
