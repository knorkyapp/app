//! The MCP prompts: listed with their arguments, and each one's text names
//! the tools to chain with the user's zone filled in.

mod common;

use common::mcp::McpHarness;
use common::unique_user_id;
use serde_json::{json, Value};

async fn rpc(h: &McpHarness, token: &str, method: &str, params: Value) -> Value {
    let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
    let response = h.rpc(Some(token), body).await;
    assert_eq!(response.status(), 200, "{method}");
    response.json().await.expect("a JSON-RPC answer")
}

#[tokio::test]
async fn the_three_routines_are_listed_with_their_arguments() {
    let h = McpHarness::start().await;
    let token = h.token(&unique_user_id("mcp-prompts"));

    let list = rpc(&h, &token, "prompts/list", json!({})).await;

    let prompts = list["result"]["prompts"].as_array().expect("prompts");
    let mut names: Vec<&str> = prompts
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    names.sort();
    assert_eq!(names, vec!["end-of-day", "month-close", "standup"]);
    for p in prompts {
        let args = p["arguments"].as_array().expect("arguments");
        let timezone = args
            .iter()
            .find(|a| a["name"] == "timezone")
            .expect("timezone");
        assert_eq!(timezone["required"], true, "{}", p["name"]);
        let client = args
            .iter()
            .find(|a| a["name"] == "client_id")
            .expect("client_id");
        assert_ne!(client["required"], true, "{}", p["name"]);
    }
}

#[tokio::test]
async fn a_prompt_fills_in_the_users_zone() {
    let h = McpHarness::start().await;
    let token = h.token(&unique_user_id("mcp-prompts"));

    let got = rpc(
        &h,
        &token,
        "prompts/get",
        json!({"name": "month-close", "arguments": {"timezone": "Europe/Berlin", "month": "2026-09"}}),
    )
    .await;

    let text = got["result"]["messages"][0]["content"]["text"]
        .as_str()
        .expect("a text message");
    assert!(
        text.starts_with("Help me close 2026-09 (Europe/Berlin)."),
        "{text}"
    );
    assert!(text.contains("get_earnings"));
    assert_eq!(got["result"]["messages"][0]["role"], "user");

    let bad = rpc(
        &h,
        &token,
        "prompts/get",
        json!({"name": "standup", "arguments": {"timezone": "Mars/Base"}}),
    )
    .await;
    assert!(bad["error"].is_object(), "{bad}");
}
