//! Due dates through MCP: `create_task` and `set_due_date` write the column
//! the apps sync, and `list_tasks` answers it and filters by `due_by`.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use serde_json::{json, Value};

#[tokio::test]
async fn a_task_is_created_with_a_due_date_and_the_date_is_changed_and_cleared() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let created = h
        .call(
            &token,
            "create_task",
            json!({"project_id": c.website, "title": "Buy nappies", "due_date": "2026-11-14"}),
        )
        .await;
    assert!(!created.is_error, "{}", created.text);
    assert_eq!(created.json["task"]["due_date"], "2026-11-14");
    let id = created.json["task"]["id"].as_str().unwrap().to_string();
    let row = h.inner.row("tasks", &id).await.unwrap();
    assert_eq!(row["due_date"], "2026-11-14");

    let moved = h
        .call(
            &token,
            "set_due_date",
            json!({"task_id": id, "due_date": "2026-11-21"}),
        )
        .await;
    assert!(!moved.is_error, "{}", moved.text);
    assert_eq!(
        h.inner.row("tasks", &id).await.unwrap()["due_date"],
        "2026-11-21"
    );

    let cleared = h
        .call(
            &token,
            "set_due_date",
            json!({"task_id": id, "due_date": null}),
        )
        .await;
    assert!(!cleared.is_error, "{}", cleared.text);
    assert_eq!(cleared.json["task"]["due_date"], Value::Null);
    assert_eq!(
        h.inner.row("tasks", &id).await.unwrap()["due_date"],
        Value::Null
    );
}

#[tokio::test]
async fn a_date_that_is_not_a_real_day_is_refused_and_nothing_is_written() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);

    let created = h
        .call(
            &token,
            "create_task",
            json!({"project_id": c.website, "title": "Never made", "due_date": "2026-02-30"}),
        )
        .await;
    assert!(created.is_error, "{}", created.text);
    assert!(created.text.contains("YYYY-MM-DD"), "{}", created.text);

    let set = h
        .call(
            &token,
            "set_due_date",
            json!({"task_id": c.open, "due_date": "Friday"}),
        )
        .await;
    assert!(set.is_error, "{}", set.text);
    assert_eq!(
        h.inner.row("tasks", &c.open).await.unwrap()["due_date"],
        Value::Null
    );
}

#[tokio::test]
async fn list_tasks_answers_the_due_date_and_due_by_keeps_the_ones_due_by_then() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    for (title, day) in [
        ("Overdue", "2026-11-10"),
        ("Today", "2026-11-13"),
        ("Later", "2026-12-01"),
    ] {
        let made = h
            .call(
                &token,
                "create_task",
                json!({"project_id": c.website, "title": title, "due_date": day}),
            )
            .await;
        assert!(!made.is_error, "{}", made.text);
    }

    let all = h
        .call(&token, "list_tasks", json!({"project_id": c.website}))
        .await;
    let undated = all
        .json
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == c.open.as_str());
    assert_eq!(undated.unwrap()["due_date"], Value::Null, "{}", all.text);

    let due = h
        .call(
            &token,
            "list_tasks",
            json!({"project_id": c.website, "due_by": "2026-11-13"}),
        )
        .await;
    assert!(!due.is_error, "{}", due.text);
    let mut titles: Vec<&str> = due
        .json
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["title"].as_str().unwrap())
        .collect();
    titles.sort();
    assert_eq!(titles, ["Overdue", "Today"]);

    let bad = h
        .call(&token, "list_tasks", json!({"due_by": "13.11.2026"}))
        .await;
    assert!(bad.is_error, "{}", bad.text);
}
