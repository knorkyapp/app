//! `list_tasks` in the orders the app's task list offers: `sort`.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use serde_json::json;

/// The titles `list_tasks` answers in `sort`, keeping only `keep`.
async fn titles(
    h: &McpHarness,
    token: &str,
    project: &str,
    sort: &str,
    keep: &[&str],
) -> Vec<String> {
    let listed = h
        .call(
            token,
            "list_tasks",
            json!({"project_id": project, "sort": sort}),
        )
        .await;
    assert!(!listed.is_error, "{}", listed.text);
    listed
        .json
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["title"].as_str().unwrap().to_string())
        .filter(|t| keep.contains(&t.as_str()))
        .collect()
}

#[tokio::test]
async fn list_tasks_sorts_by_due_date_or_title_and_refuses_an_unknown_order() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp");
    let c = seed_catalog(&h, &user).await;
    let token = h.token(&user);
    // made in this order, each on top: the own order is Mango, apple, Zebra
    for (title, due) in [
        ("Zebra", Some("2026-12-01")),
        ("apple", None),
        ("Mango", Some("2026-11-20")),
    ] {
        let made = h
            .call(
                &token,
                "create_task",
                json!({"project_id": c.website, "title": title, "due_date": due}),
            )
            .await;
        assert!(!made.is_error, "{}", made.text);
    }
    let ours = ["Zebra", "apple", "Mango"];

    assert_eq!(
        titles(&h, &token, &c.website, "due", &ours).await,
        ["Mango", "Zebra", "apple"]
    );
    assert_eq!(
        titles(&h, &token, &c.website, "title", &ours).await,
        ["apple", "Mango", "Zebra"]
    );
    assert_eq!(
        titles(&h, &token, &c.website, "own", &ours).await,
        ["Mango", "apple", "Zebra"]
    );

    let bad = h
        .call(&token, "list_tasks", json!({"sort": "priority"}))
        .await;
    assert!(bad.is_error, "{}", bad.text);
    assert!(bad.text.contains("sort must be"), "{}", bad.text);
}
