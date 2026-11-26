mod common;

use common::mcp::McpHarness;
use common::{spawn_app, test_config, unique_user_id, MockIssuer, AUDIENCE};
use serde_json::json;

fn initialize() -> serde_json::Value {
    json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": "2025-06-18", "capabilities": {},
        "clientInfo": {"name": "test", "version": "1"}}})
}

#[tokio::test]
async fn without_a_token_mcp_answers_401_pointing_at_the_metadata() {
    let h = McpHarness::start().await;
    let response = h.rpc(None, initialize()).await;
    assert_eq!(response.status(), 401);
    let challenge = response.headers()["www-authenticate"]
        .to_str()
        .unwrap()
        .to_string();
    let metadata = format!(
        "http://{}/.well-known/oauth-protected-resource/mcp",
        h.inner.addr
    );
    assert_eq!(
        challenge,
        format!("Bearer resource_metadata=\"{metadata}\"")
    );
}

#[tokio::test]
async fn the_metadata_names_the_resource_and_the_issuer() {
    let h = McpHarness::start().await;
    for path in [
        "/.well-known/oauth-protected-resource/mcp",
        "/.well-known/oauth-protected-resource",
    ] {
        let doc: serde_json::Value = h
            .inner
            .client
            .get(format!("http://{}{path}", h.inner.addr))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(doc["resource"], h.resource.as_str(), "{path}");
        assert_eq!(
            doc["authorization_servers"],
            json!([h.inner.mock.base_url()]),
            "{path}"
        );
        assert_eq!(doc["bearer_methods_supported"], json!(["header"]), "{path}");
        assert_eq!(
            doc["scopes_supported"],
            json!(["openid", "offline_access", "email"]),
            "{path}"
        );
    }
}

#[tokio::test]
async fn the_openai_domain_challenge_is_the_token_alone_as_plain_text() {
    let path = "/.well-known/openai-apps-challenge";
    let h = McpHarness::start_with(Some("tok-123")).await;
    let response = h
        .inner
        .client
        .get(format!("http://{}{path}", h.inner.addr))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    assert_eq!(
        response.headers()["content-type"],
        "text/plain; charset=utf-8"
    );
    assert_eq!(response.text().await.unwrap(), "tok-123");

    // none set: nothing to prove, nothing served
    let h = McpHarness::start().await;
    let status = h
        .inner
        .client
        .get(format!("http://{}{path}", h.inner.addr))
        .send()
        .await
        .unwrap()
        .status();
    assert_eq!(status, 404);
}

#[tokio::test]
async fn a_sync_token_is_refused_at_mcp() {
    let h = McpHarness::start().await;
    let sync_token = h.inner.mock.token(&unique_user_id("aud"), AUDIENCE, 3600);
    assert_eq!(h.rpc(Some(&sync_token), initialize()).await.status(), 401);
}

#[tokio::test]
async fn an_mcp_token_is_refused_by_the_sync_routes() {
    let h = McpHarness::start().await;
    let mcp_token = h.token(&unique_user_id("aud"));
    let status = h
        .inner
        .client
        .get(format!("http://{}/sync/status", h.inner.addr))
        .bearer_auth(mcp_token)
        .send()
        .await
        .unwrap()
        .status();
    assert_eq!(status, 401);
}

#[tokio::test]
async fn an_mcp_token_initializes_and_lists_tools() {
    let h = McpHarness::start().await;
    let token = h.token(&unique_user_id("init"));
    let response = h.rpc(Some(&token), initialize()).await;
    assert_eq!(response.status(), 200);
    let answer: serde_json::Value = response.json().await.unwrap();
    assert_eq!(answer["result"]["serverInfo"]["name"], "sync-api");
    let list: serde_json::Value = h
        .rpc(
            Some(&token),
            json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
        )
        .await
        .json()
        .await
        .unwrap();
    assert!(list["result"]["tools"].is_array());
}

#[tokio::test]
async fn a_foreign_origin_is_refused() {
    let h = McpHarness::start().await;
    let token = h.token(&unique_user_id("origin"));
    let status = h
        .inner
        .client
        .post(format!("http://{}/mcp", h.inner.addr))
        .header("accept", "application/json, text/event-stream")
        .header("origin", "https://evil.example")
        .bearer_auth(&token)
        .json(&initialize())
        .send()
        .await
        .unwrap()
        .status();
    assert_eq!(status, 403);
}

#[tokio::test]
async fn without_mcp_resource_there_is_no_mcp_and_no_metadata() {
    let mock = MockIssuer::start().await;
    let (addr, _server) = spawn_app(test_config(mock.base_url(), AUDIENCE, None)).await;
    let client = reqwest::Client::new();
    for path in ["/mcp", "/.well-known/oauth-protected-resource/mcp"] {
        let status = client
            .get(format!("http://{addr}{path}"))
            .send()
            .await
            .unwrap()
            .status();
        assert_eq!(status, 404, "{path}");
    }
}

#[tokio::test]
async fn one_users_burst_does_not_limit_another_user_from_the_same_address() {
    let h = McpHarness::start().await;
    let busy = h.token(&unique_user_id("busy"));
    let calm = h.token(&unique_user_id("calm"));
    let list = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"});
    let mut limited = false;
    for _ in 0..200 {
        if h.rpc(Some(&busy), list.clone()).await.status() == 429 {
            limited = true;
            break;
        }
    }
    assert!(limited, "a burst of 200 must hit the per-user limit");
    assert_eq!(h.rpc(Some(&calm), list).await.status(), 200);
}

#[tokio::test]
async fn bad_tokens_are_limited_per_address() {
    let h = McpHarness::start().await;
    let mut statuses = Vec::new();
    for _ in 0..300 {
        statuses.push(
            h.rpc(Some("not-a-token"), initialize())
                .await
                .status()
                .as_u16(),
        );
    }
    assert!(statuses.contains(&401));
    assert!(
        statuses.contains(&429),
        "300 bad tokens must hit the per-IP limit"
    );
}
