//! A running app with MCP on, a token for the MCP audience, and a minimal
//! JSON-RPC client for Streamable HTTP (one POST per message, JSON answers).

use serde_json::{json, Value};

use super::upload::Harness;
use super::{test_config, MockIssuer, AUDIENCE};

pub struct McpHarness {
    pub inner: Harness,
    pub resource: String,
}

pub struct ToolAnswer {
    pub is_error: bool,
    pub text: String,
    pub json: Value,
}

impl McpHarness {
    pub async fn start() -> McpHarness {
        // The resource names the bound port, so bind first: start the app on
        // a fixed free port picked by binding and dropping a listener.
        let port = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        let resource = format!("http://127.0.0.1:{port}/mcp");
        let mock = MockIssuer::start().await;
        let mut config = test_config(mock.base_url(), AUDIENCE, None);
        config.bind = format!("127.0.0.1:{port}");
        config.mcp_resource = Some(resource.clone());
        config.cors_allowed_origins = vec!["http://localhost:1420".to_string()];
        let inner = Harness::from_parts(mock, config).await;
        McpHarness { inner, resource }
    }

    pub fn token(&self, user: &str) -> String {
        self.inner.mock.token(user, &self.resource, 3600)
    }

    pub async fn rpc(&self, token: Option<&str>, body: Value) -> reqwest::Response {
        let mut req = self
            .inner
            .client
            .post(format!("http://{}/mcp", self.inner.addr))
            .header("accept", "application/json, text/event-stream")
            .header("mcp-protocol-version", "2025-06-18")
            .json(&body);
        if let Some(token) = token {
            req = req.bearer_auth(token);
        }
        req.send().await.expect("posting to /mcp")
    }

    pub async fn call(&self, token: &str, tool: &str, args: Value) -> ToolAnswer {
        let body = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                          "params": {"name": tool, "arguments": args}});
        let response = self.rpc(Some(token), body).await;
        assert_eq!(response.status(), 200, "tools/call {tool}");
        let answer: Value = response.json().await.expect("a JSON-RPC answer");
        let result = &answer["result"];
        assert!(result.is_object(), "no result for {tool}: {answer}");
        let text = result["content"][0]["text"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        ToolAnswer {
            is_error: result["isError"].as_bool().unwrap_or(false),
            json: serde_json::from_str(&text).unwrap_or(Value::Null),
            text,
        }
    }
}
