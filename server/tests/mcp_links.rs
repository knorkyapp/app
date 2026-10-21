//! Issue links through MCP: `list_tasks` shows each task's links and finds
//! a task by its issue, and `create_task` links a new task the way the app's
//! `createTaskFromIssue` does.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::put;
use serde_json::{json, Value};

const T: &str = "2026-10-01T08:00:00.000Z";

/// Links the catalog's open task to Linear LIN-7 and to GitHub acme/site#42.
async fn link_open_task(h: &McpHarness, user: &str) -> common::mcp::Catalog {
    let c = seed_catalog(h, user).await;
    let (linear, github) = (
        format!("{}:linear:uuid-7", c.open),
        format!("{}:github:acme/site#42", c.open),
    );
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(
                    1,
                    "task_links",
                    &linear,
                    json!({
                        "task_id": c.open, "source": "linear", "external_id": "uuid-7",
                        "identifier": "LIN-7", "url": "https://linear.app/acme/issue/LIN-7",
                        "linked_at": T, "status": "inProgress", "status_name": "In Progress"
                    })
                ),
                put(
                    2,
                    "task_links",
                    &github,
                    json!({
                        "task_id": c.open, "source": "github", "external_id": "acme/site#42",
                        "identifier": "site#42", "url": "https://github.com/acme/site/issues/42",
                        "linked_at": "2026-10-01T09:00:00.000Z"
                    })
                ),
            ]),
        )
        .await;
    c
}

fn ids(answer: &Value) -> Vec<&str> {
    answer
        .as_array()
        .expect("a list")
        .iter()
        .map(|t| t["id"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn list_tasks_shows_each_tasks_links_in_the_order_they_were_made() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = link_open_task(&h, &user).await;

    let answer = h.call(&h.token(&user), "list_tasks", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
    let open = answer
        .json
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == c.open)
        .expect("the open task");
    assert_eq!(
        open["links"],
        json!([
            {"source": "linear", "external_id": "uuid-7", "identifier": "LIN-7",
             "url": "https://linear.app/acme/issue/LIN-7", "status": "inProgress",
             "status_name": "In Progress"},
            {"source": "github", "external_id": "acme/site#42", "identifier": "site#42",
             "url": "https://github.com/acme/site/issues/42", "status": null,
             "status_name": null},
        ])
    );
}

#[tokio::test]
async fn list_tasks_finds_a_task_by_any_name_of_its_issue() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = link_open_task(&h, &user).await;
    let token = h.token(&user);

    for issue in [
        "LIN-7",
        "lin-7",
        "acme/site#42",
        "Site#42",
        "https://github.com/acme/site/issues/42",
    ] {
        let answer = h
            .call(
                &token,
                "list_tasks",
                json!({"issue": issue, "status": "all"}),
            )
            .await;
        assert!(!answer.is_error, "{issue}: {}", answer.text);
        assert_eq!(ids(&answer.json), vec![c.open.as_str()], "{issue}");
    }
    let none = h
        .call(&token, "list_tasks", json!({"issue": "LIN-8"}))
        .await;
    assert_eq!(none.json, json!([]));
}

#[tokio::test]
async fn another_users_link_finds_nothing() {
    let h = McpHarness::start().await;
    let (owner, other) = (unique_user_id("mcp"), unique_user_id("mcp"));
    link_open_task(&h, &owner).await;
    seed_catalog(&h, &other).await;

    let answer = h
        .call(&h.token(&other), "list_tasks", json!({"issue": "LIN-7"}))
        .await;

    assert_eq!(answer.json, json!([]));
}

#[tokio::test]
async fn create_task_with_a_github_link_writes_the_link_the_app_writes() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;

    let answer = h
        .call(
            &h.token(&user),
            "create_task",
            json!({"project_id": c.website, "title": "Fix the footer",
                   "link": {"source": "github", "external_id": "acme/site#9"}}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    let id = answer.json["task"]["id"].as_str().unwrap();
    assert_eq!(
        answer.json["task"]["link"],
        json!({"source": "github", "external_id": "acme/site#9", "identifier": "site#9",
               "url": "https://github.com/acme/site/issues/9"})
    );
    let row = h
        .inner
        .row("task_links", &format!("{id}:github:acme/site#9"))
        .await
        .expect("the link row");
    assert_eq!(row["task_id"], id);
    assert_eq!(row["identifier"], "site#9");
    assert_eq!(row["status"], Value::Null);
    let task = h.inner.row("tasks", id).await.unwrap();
    assert_eq!(row["linked_at"], task["created_at"]);
    assert_eq!(row["user_id"], user);
}

#[tokio::test]
async fn create_task_for_an_issue_already_linked_creates_nothing() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = link_open_task(&h, &user).await;

    let answer = h
        .call(
            &h.token(&user),
            "create_task",
            json!({"project_id": c.website, "title": "Twice",
                   "link": {"source": "linear", "external_id": "uuid-7", "identifier": "LIN-7",
                            "url": "https://linear.app/acme/issue/LIN-7"}}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(
        answer.text,
        "LIN-7 is already linked to the task \"Write invoice\"; nothing was created."
    );
    let titled: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE user_id = $1 AND title = 'Twice'")
            .bind(&user)
            .fetch_one(&h.inner.pool)
            .await
            .unwrap();
    assert_eq!(titled, 0);
}

#[tokio::test]
async fn create_task_refuses_a_linear_link_without_its_identifier() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;

    let answer = h
        .call(
            &h.token(&user),
            "create_task",
            json!({"project_id": c.website, "title": "No key",
                   "link": {"source": "linear", "external_id": "uuid-9"}}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(
        answer.text,
        "A Linear link needs the issue's identifier (e.g. LIN-123) and url."
    );
}
