//! The MCP tools work only for accounts whose plan has the `api` feature;
//! signing in works on every plan, so the assistant can say why.

mod common;

use common::mcp::{seed_catalog, McpHarness};
use common::{free, free_with_api, set_capabilities, unique_user_id};
use serde_json::json;

#[tokio::test]
async fn a_tool_call_without_the_api_feature_needs_a_paid_plan() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-paid");
    set_capabilities(&h.inner.pool, &user, free()).await;

    let answer = h.call(&h.token(&user), "list_clients", json!({})).await;

    assert!(answer.is_error, "{}", answer.text);
    assert_eq!(answer.text, "needs a paid plan");
}

#[tokio::test]
async fn a_writing_tool_without_the_api_feature_writes_nothing() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-paid");
    let c = seed_catalog(&h, &user).await;
    set_capabilities(&h.inner.pool, &user, free()).await;

    let answer = h
        .call(&h.token(&user), "start_timer", json!({"task_id": c.open}))
        .await;

    assert_eq!(answer.text, "needs a paid plan");
    let running: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM time_entries WHERE user_id = $1 AND end_time IS NULL",
    )
    .bind(&user)
    .fetch_one(&h.inner.pool)
    .await
    .unwrap();
    assert_eq!(running, 0);
}

#[tokio::test]
async fn a_tool_call_with_the_api_feature_works() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-paid");
    set_capabilities(&h.inner.pool, &user, free_with_api()).await;

    let answer = h.call(&h.token(&user), "list_clients", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
}

#[tokio::test]
async fn an_account_without_stored_capabilities_has_the_api() {
    let h = McpHarness::start().await;
    let user = unique_user_id("mcp-paid");

    let answer = h.call(&h.token(&user), "list_clients", json!({})).await;

    assert!(!answer.is_error, "{}", answer.text);
}
