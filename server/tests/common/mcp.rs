//! A running app with MCP on, a token for the MCP audience, and a minimal
//! JSON-RPC client for Streamable HTTP (one POST per message, JSON answers).

use serde_json::{json, Value};

use super::upload::{new_id, patch, put, Device, Harness};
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
        McpHarness::start_with(None).await
    }

    /// With OpenAI's domain challenge token set to `challenge`.
    pub async fn start_with(challenge: Option<&str>) -> McpHarness {
        // The resource names the bound port, so bind first and serve on that
        // very socket: dropping it and binding again lets a parallel test
        // take the port in between.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("binding the MCP test app's listener");
        let port = listener.local_addr().unwrap().port();
        let resource = format!("http://127.0.0.1:{port}/mcp");
        let mock = MockIssuer::start().await;
        let mut config = test_config(mock.base_url(), AUDIENCE, None);
        config.bind = format!("127.0.0.1:{port}");
        config.mcp_resource = Some(resource.clone());
        config.cors_allowed_origins = vec!["http://localhost:1420".to_string()];
        config.openai_apps_challenge = challenge.map(str::to_string);
        let inner = Harness::from_parts_on(mock, config, listener).await;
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

/// What [`seed_catalog`] wrote: the device it uploaded as, and every id.
pub struct Catalog {
    pub device: Device,
    pub client: String,
    pub website: String,
    pub archived: String,
    pub gone: String,
    pub open: String,
    pub done: String,
    pub in_old: String,
    pub in_gone: String,
}

/// A setting the account holds, as a device uploads it.
pub fn setting(op: i64, name: &str, value: &str, updated_at: &str) -> Value {
    put(
        op,
        "account_settings",
        &new_id("setting"),
        json!({"name": name, "value": value, "created_at": updated_at, "updated_at": updated_at}),
    )
}

/// Switches breaks on for the catalog's account, as the app does: the server
/// starts a break only while they are on.
pub async fn breaks_on(h: &McpHarness, c: &Catalog) {
    let t = "2026-10-01T08:00:00.000Z";
    h.inner
        .upload_ok(&c.device, json!([setting(1, "breaks_enabled", "true", t)]))
        .await;
}

/// Seeds `user` through the real upload path (a device of the same user),
/// so the rows are exactly what the apps write: a client "Acme" with an
/// active project "Website", an archived project "Old" and a deleted
/// project "Gone"; in "Website" an open task "Write invoice", a done task
/// "Old invoice" and a deleted task "Deleted"; a task "In old" in "Old" and
/// a task "In gone" in "Gone" that is itself not deleted.
pub async fn seed_catalog(h: &McpHarness, user: &str) -> Catalog {
    let device = h.inner.device(user, "desk");
    let (client, website, archived, gone) = (
        new_id("client"),
        new_id("project"),
        new_id("project"),
        new_id("project"),
    );
    let (open, done, deleted, in_old, in_gone) = (
        new_id("task"),
        new_id("task"),
        new_id("task"),
        new_id("task"),
        new_id("task"),
    );
    let t = "2026-10-01T08:00:00.000Z";
    let ws = &device.workspace;
    h.inner
        .upload_ok(
            &device,
            json!([
                put(1, "clients", &client, json!({"workspace_id": ws, "name": "Acme", "color": "#000", "created_at": t, "updated_at": t})),
                put(2, "projects", &website, json!({"workspace_id": ws, "client_id": client, "name": "Website", "color": "#000", "created_at": t, "updated_at": t})),
                put(3, "projects", &archived, json!({"workspace_id": ws, "client_id": client, "name": "Old", "color": "#000", "archived": 1, "created_at": t, "updated_at": t})),
                put(4, "projects", &gone, json!({"workspace_id": ws, "client_id": client, "name": "Gone", "color": "#000", "created_at": t, "updated_at": t})),
                put(5, "tasks", &open, json!({"project_id": website, "title": "Write invoice", "created_at": t, "updated_at": t})),
                put(6, "tasks", &done, json!({"project_id": website, "title": "Old invoice", "done": 1, "created_at": t, "updated_at": t})),
                put(7, "tasks", &deleted, json!({"project_id": website, "title": "Deleted", "created_at": t, "updated_at": t, "deleted_at": t})),
                put(8, "tasks", &in_old, json!({"project_id": archived, "title": "In old", "created_at": t, "updated_at": t})),
                put(9, "tasks", &in_gone, json!({"project_id": gone, "title": "In gone", "created_at": t, "updated_at": t})),
                patch(10, "projects", &gone, json!({"deleted_at": t, "updated_at": t})),
            ]),
        )
        .await;
    // Deleting "Gone" cascaded to "In gone". Revive the task alone, straight
    // in Postgres: a live task under a deleted project (as a sync race can
    // leave one) must still never be listed, so the lists have to check the
    // parent rather than lean on the cascade.
    sqlx::query("UPDATE tasks SET deleted_at = NULL WHERE id = $1")
        .bind(&in_gone)
        .execute(&h.inner.pool)
        .await
        .expect("reviving the task in the deleted project");
    Catalog {
        device,
        client,
        website,
        archived,
        gone,
        open,
        done,
        in_old,
        in_gone,
    }
}
