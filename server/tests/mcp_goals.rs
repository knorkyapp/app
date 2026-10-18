//! `list_client_goals`, over goals seeded through the real upload path.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::{new_id, patch, put};
use serde_json::json;

#[tokio::test]
async fn a_clients_live_goals_are_listed_ascending_by_minutes() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-goals");
    let c = seed_catalog(&h, &user).await;
    let (big, small, gone) = (new_id("goal"), new_id("goal"), new_id("goal"));
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(
            &c.device,
            json!([
                put(1, "client_goals", &big, json!({"client_id": c.client, "label": "Desired", "minutes": 7200, "created_at": t, "updated_at": t})),
                put(2, "client_goals", &small, json!({"client_id": c.client, "label": "", "minutes": 3990, "created_at": t, "updated_at": t})),
                put(3, "client_goals", &gone, json!({"client_id": c.client, "label": "Removed", "minutes": 60, "created_at": t, "updated_at": t})),
                patch(4, "client_goals", &gone, json!({"deleted_at": t, "updated_at": t})),
            ]),
        )
        .await;

    let answer = h
        .call(
            &h.token(&user),
            "list_client_goals",
            json!({"client_id": c.client}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(
        answer.json,
        json!({"client_id": c.client, "client": "Acme", "goals": [
            {"id": small, "label": "", "minutes": 3990, "hm": "66:30"},
            {"id": big, "label": "Desired", "minutes": 7200, "hm": "120:00"},
        ]})
    );
}

#[tokio::test]
async fn a_client_without_goals_has_an_empty_list() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-goals");
    let c = seed_catalog(&h, &user).await;

    let answer = h
        .call(
            &h.token(&user),
            "list_client_goals",
            json!({"client_id": c.client}),
        )
        .await;

    assert!(!answer.is_error, "{}", answer.text);
    assert_eq!(answer.json["goals"], json!([]));
}

#[tokio::test]
async fn another_users_client_reads_as_missing() {
    let h = McpHarness::start().await;
    let (a, b) = (unique_user_id("mcp-a"), unique_user_id("mcp-b"));
    seed_catalog(&h, &a).await;
    let theirs = seed_catalog(&h, &b).await;

    let answer = h
        .call(
            &h.token(&a),
            "list_client_goals",
            json!({"client_id": theirs.client}),
        )
        .await;

    assert!(answer.is_error);
    assert_eq!(answer.text, "No client with that id in your account.");
}
