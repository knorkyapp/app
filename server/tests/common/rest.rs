//! A running app with MCP on (so REST answers can be compared with the MCP
//! tools'), API keys made straight through `sync_api::api_keys`, and a
//! small client for `/api/v1`.

use reqwest::{Method, StatusCode};
use serde_json::Value;
use sync_api::api_keys;

use super::mcp::McpHarness;
use super::AUDIENCE;

pub struct RestHarness {
    pub mcp: McpHarness,
}

/// An answer: its status and its body as JSON (`Null` when not JSON).
pub struct Answer {
    pub status: StatusCode,
    pub json: Value,
}

impl RestHarness {
    pub async fn start() -> RestHarness {
        RestHarness {
            mcp: McpHarness::start().await,
        }
    }

    pub fn pool(&self) -> &sqlx::PgPool {
        &self.mcp.inner.pool
    }

    /// A new key for `user`, never expiring.
    pub async fn key(&self, user: &str) -> String {
        api_keys::create(self.pool(), user, "test", None, false)
            .await
            .expect("making a test key")
            .key
    }

    /// A sign-in token for the sync API's audience, as the apps hold.
    pub fn app_token(&self, user: &str) -> String {
        self.mcp.inner.mock.token(user, AUDIENCE, 3600)
    }

    pub fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.mcp.inner.addr)
    }

    /// `method path` with `Authorization: <authorization>` (none when
    /// `None`) and a JSON body when given.
    pub async fn raw(
        &self,
        authorization: Option<&str>,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Answer {
        let mut request = self.mcp.inner.client.request(method, self.url(path));
        if let Some(authorization) = authorization {
            request = request.header("authorization", authorization);
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request.send().await.expect("the test app answers");
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        Answer {
            status,
            json: serde_json::from_str(&text).unwrap_or(Value::Null),
        }
    }

    /// `method path` with `Bearer <key>`.
    pub async fn send(
        &self,
        key: &str,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Answer {
        self.raw(Some(&format!("Bearer {key}")), method, path, body)
            .await
    }

    pub async fn get(&self, key: &str, path: &str) -> Answer {
        self.send(key, Method::GET, path, None).await
    }
}
