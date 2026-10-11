# Hosted MCP Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An MCP endpoint at `<api>/mcp` inside the sync API, signed in through Logto, with eleven tools over the user's clients, projects, tasks, timers and totals, where the server banks the timers it starts like a device does.

**Architecture:** A new `server/src/mcp/` module mounted into the existing axum router: a Protected Resource Metadata route, an auth middleware (Logto JWT with audience `MCP_RESOURCE`, per-user and per-IP rate limits), and an `rmcp` Streamable HTTP service (stateless, JSON responses). Reads are SQL bound to the token's `sub`; writes are `UploadOp`s run through the existing `apply::apply_op` as the pseudo-device `ai-assistant`, one transaction per tool call. A background "banker" banks the AI's running entries every 15 s. The apps get "AI assistant" labels and a Settings block that reads the MCP address from the server.

**Tech Stack:** Rust (axum 0.8, sqlx 0.9 with compile-time-checked queries and committed `server/.sqlx/`, rmcp 3.5, schemars 1, chrono + chrono-tz, uuid, governor 0.10), Vue 3 + Pinia + vitest, Tauri 2 (desktop Rust command).

**Spec:** `docs/superpowers/specs/2026-10-10-mcp-server-design.md` — read it first; this plan argues from it.

## Global Constraints

- Never write the app's name or slug literally in code (AGENTS.md). Server-side names need no brand: the MCP server name is `env!("CARGO_PKG_NAME")` (`sync-api`), its title "Time tracker". The pseudo-device id is `ai-assistant`.
- All user-facing app text goes through `src/i18n/index.ts`, English and German (German uses "du").
- Schema changes only as new migrations: server `server/migrations/0008_running_owner_index.sql`. No desktop schema change.
- `.vue` blocks: template ≤ 150, script ≤ 200, style ≤ 150 lines; never add to the `.eslintrc.cjs` warn list.
- Static SQL uses sqlx macros (`query!`, `query_as!`, `query_scalar!`); after adding any, regenerate `server/.sqlx/` (see "Running the server checks" below) and commit it.
- Timestamps written exactly as the app writes them: `YYYY-MM-DDTHH:MM:SS.mmmZ` (UTC, milliseconds, `Z`). Ids: lowercase hyphenated UUID v4.
- Booleans in synced rows are integers `0`/`1`; the upload validator refuses JSON `true`/`false`.
- `MCP_RESOURCE` unset ⇒ no `/mcp`, no metadata routes, one `tracing::info!` line at startup.
- Timer credit rule: `speed(N) = 1` if `N <= 1` else `1/N`; `credited = duration_ms + max(0, now − (heartbeat_at ?? start_time)) × speed(N)`, rounded to the nearest ms; N = the user's running entries (`end_time IS NULL AND deleted_at IS NULL`).
- Banker interval: 15 s. Rate limits: per user 10 requests/s, burst 60; per IP for missing/invalid tokens 10/s, burst 100. Both answer `429` with `{"error": …}`.
- Commit after each task. Every commit message ends with:

```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TBXD4VE8bRZXTutDyhZMqG
```

- Do not stop or restart the vite dev server on :1420, the cloudflared tunnel, or the docker compose services.

### Running the server checks (Windows, Git Bash)

```bash
cd /p/knorky/server
PW=$(grep '^POSTGRES_PASSWORD=' ../.env | cut -d= -f2-)
export DATABASE_URL="postgres://knorky:$PW@127.0.0.1:5432/postgres"
cargo test                                   # all server tests
cargo test --test mcp_tools                  # one file
cargo clippy --all-targets -- -D warnings
cargo fmt --check
# after adding or changing a sqlx macro query:
DATABASE_URL="postgres://knorky:$PW@127.0.0.1:5432/sqlx_prepare" sh -c \
  'sqlx database create && sqlx migrate run --source migrations && cargo sqlx prepare -- --all-targets'
```

Frontend: `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm format:check` from the repo root. Desktop: `cargo test --manifest-path src-tauri/Cargo.toml` and `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` (needs `mkdir -p dist` once).

## Review Focus

1. **Archived or deleted parents.** A task in a deleted project, an entry of a deleted task: list tools hide them, `create_task` refuses a deleted or archived project, totals skip entries of deleted tasks. Test in Task 3 (lists) and Task 6 (totals).
2. **A stale or foreign id.** Any tool given an id of another user's row, a deleted row or a made-up string answers the same "No … with that id in your account." and writes nothing. Tests in Tasks 3, 4 and 5.
3. **Starting the task that is already running** (on a device or by the AI) must not open a second entry, with or without `keep_others_running`. Test in Task 5.
4. **A timer stopped on a device while the banker holds an old view**: the banker's next beat must not resurrect or rewrite it. Test in Task 7.
5. **A day range in a time zone across DST** (`Europe/Berlin`, 2026-10-25 has 25 hours): totals use the zone's real midnights, not 24 h steps. Test in Task 6.

---

### Task 1: `MCP_RESOURCE`, the metadata document, the auth gate and the empty MCP service

**Files:**

- Modify: `server/Cargo.toml` (dependencies)
- Modify: `server/src/config.rs` (field, parsing, Debug, tests)
- Modify: `server/src/lib.rs` (`pub mod mcp;`, `AppState::mcp`, build it, spawn background tasks in `serve`)
- Modify: `server/src/app.rs` (mount MCP routes outside the per-IP governor)
- Create: `server/src/mcp/mod.rs`, `server/src/mcp/metadata.rs`, `server/src/mcp/auth.rs`, `server/src/mcp/limits.rs`, `server/src/mcp/server.rs`
- Modify: `server/tests/common/mod.rs` (`test_config` gets `mcp_resource: None`)
- Create: `server/tests/common/mcp.rs` (JSON-RPC test client + harness)
- Create: `server/tests/mcp_auth.rs`

**Interfaces:**

- Produces: `sync_api::mcp::ASSISTANT_DEVICE_ID: &str = "ai-assistant"`; `sync_api::mcp::McpState { resource: String, metadata_url: String, verifier: auth::oidc::Verifier, limits: limits::Limits }`; `AppState.mcp: Option<Arc<McpState>>`; `Config.mcp_resource: Option<String>`; request extension `mcp::auth::McpUser(pub String)` (the verified `sub`); `mcp::server::Tools { pool: PgPool, columns: Arc<Columns> }` with `#[tool_router]` (tools added by later tasks) and the helper `mcp::server::user(&RequestContext<RoleServer>) -> Result<String, McpError>`.
- Test support produces (`tests/common/mcp.rs`): `McpHarness::start() -> McpHarness` (fields `inner: upload::Harness`, `resource: String`), `McpHarness::token(&self, user: &str) -> String` (MCP audience), `McpHarness::call(&self, token: &str, tool: &str, args: Value) -> ToolAnswer` where `ToolAnswer { is_error: bool, text: String, json: Value }` (`json` = text parsed as JSON, or `Value::Null`), `McpHarness::rpc(&self, token: Option<&str>, body: Value) -> reqwest::Response`.

- [ ] **Step 1: Add dependencies.** In `server/Cargo.toml` `[dependencies]` add:

```toml
chrono-tz = "0.10"
governor = "0.10.4"
rmcp = { version = "3.5.1", default-features = false, features = ["server", "macros", "transport-streamable-http-server"] }
schemars = "1"
uuid = { version = "1", features = ["v4"] }
```

and add `"clock"` to chrono's features (`features = ["std", "clock"]`; `Utc::now()` needs it). Run `cargo build` and confirm it compiles. (rmcp 3.5.1 needs Rust ≥ 1.88; the toolchain is 1.96. It was compiled against axum 0.8.9 in a probe: tools, `Parameters<T>` and reading `http::request::Parts` from `RequestContext::extensions` all work.)

- [ ] **Step 2: Config — failing tests first.** Add to `config.rs` tests:

```rust
fn with_mcp_resource(value: Option<&str>) -> Result<Config, String> {
    let mut vars: HashMap<&str, &str> = HashMap::new();
    vars.insert("DATABASE_URL", "postgres://example/db");
    vars.insert("OIDC_ISSUER", "https://example.test/oidc");
    vars.insert("API_RESOURCE", "https://example.test");
    vars.insert("SYNC_SIGNING_KEY", "unused-in-this-test");
    vars.insert("POWERSYNC_PUBLIC_URL", "https://example.test:8090");
    if let Some(value) = value {
        vars.insert("MCP_RESOURCE", value);
    }
    Config::from_source(|name| vars.get(name).map(|v| v.to_string()))
}

#[test]
fn mcp_is_off_unless_its_resource_is_named() {
    assert_eq!(with_mcp_resource(None).unwrap().mcp_resource, None);
    assert_eq!(with_mcp_resource(Some(" ")).unwrap().mcp_resource, None);
}

#[test]
fn an_mcp_resource_is_kept_exactly() {
    let config = with_mcp_resource(Some("https://api.example.test/mcp")).unwrap();
    assert_eq!(config.mcp_resource.as_deref(), Some("https://api.example.test/mcp"));
}

#[test]
fn a_malformed_mcp_resource_fails_fast_naming_the_variable() {
    for bad in [
        "api.example.test/mcp",
        "ftp://api.example.test/mcp",
        "https://api.example.test/mcp/",
        "https://api.example.test/mcp?x=1",
        "https://api.example.test/mcp#x",
        "https://API.example.test/mcp",
    ] {
        let err = with_mcp_resource(Some(bad)).unwrap_err();
        assert!(err.starts_with("MCP_RESOURCE"), "{bad}: {err}");
    }
}
```

Run `cargo test --lib config` → FAIL (no field).

- [ ] **Step 3: Config — implement.** Field with doc comment:

```rust
/// `MCP_RESOURCE`: the MCP endpoint's canonical address, e.g.
/// `https://api.example.com/mcp`. The token audience AI clients must
/// carry, the `resource` in the protected-resource metadata, and (its
/// host) the only `Host` `/mcp` accepts. Unset, the MCP endpoint is off.
pub mcp_resource: Option<String>,
```

Parse with `parse_mcp_resource(get("MCP_RESOURCE"))`: empty/whitespace ⇒ `None`; otherwise `reqwest::Url::parse`, require scheme `http`/`https`, a host, no query, no fragment, no trailing `/`, and that `url.as_str() == value` (this catches upper-case hosts and other normalisations, since Claude compares the address character for character). Error text: `MCP_RESOURCE must be an http(s) URL like https://api.example.com/mcp, with no trailing slash, query or fragment (got {value:?})`. Add `.field("mcp_resource", &self.mcp_resource)` to `Debug`. Add `mcp_resource: None` to `tests/common/mod.rs::test_config`. Run tests → PASS.

- [ ] **Step 4: Write `server/tests/common/mcp.rs`.**

```rust
//! A running app with MCP on, a token for the MCP audience, and a minimal
//! JSON-RPC client for Streamable HTTP (one POST per message, JSON answers).

use serde_json::{json, Value};

use super::upload::Harness;
use super::{database_url, spawn_app, test_config, MockIssuer, AUDIENCE};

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
        let text = result["content"][0]["text"].as_str().unwrap_or_default().to_string();
        ToolAnswer {
            is_error: result["isError"].as_bool().unwrap_or(false),
            json: serde_json::from_str(&text).unwrap_or(Value::Null),
            text,
        }
    }
}
```

Add `Harness::from_parts(mock: MockIssuer, config: Config) -> Harness` to `tests/common/upload.rs` (spawn the app with `config`, connect the read-back pool from `database_url()`), and make `Harness::start_with_database_url` use it. Add `pub mod mcp;` to `tests/common/mod.rs`.

- [ ] **Step 5: Write `server/tests/mcp_auth.rs` (failing).**

```rust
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
    let challenge = response.headers()["www-authenticate"].to_str().unwrap().to_string();
    let metadata = format!(
        "http://{}/.well-known/oauth-protected-resource/mcp",
        h.inner.addr
    );
    assert_eq!(challenge, format!("Bearer resource_metadata=\"{metadata}\""));
}

#[tokio::test]
async fn the_metadata_names_the_resource_and_the_issuer() {
    let h = McpHarness::start().await;
    for path in ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"] {
        let doc: serde_json::Value = h.inner.client
            .get(format!("http://{}{path}", h.inner.addr)).send().await.unwrap()
            .json().await.unwrap();
        assert_eq!(doc["resource"], h.resource.as_str(), "{path}");
        assert_eq!(doc["authorization_servers"], json!([h.inner.mock.base_url()]), "{path}");
        assert_eq!(doc["bearer_methods_supported"], json!(["header"]), "{path}");
        assert_eq!(doc["scopes_supported"], json!([]), "{path}");
    }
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
    let status = h.inner.client
        .get(format!("http://{}/sync/status", h.inner.addr))
        .bearer_auth(mcp_token).send().await.unwrap().status();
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
        .rpc(Some(&token), json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}))
        .await.json().await.unwrap();
    assert!(list["result"]["tools"].is_array());
}

#[tokio::test]
async fn a_foreign_origin_is_refused() {
    let h = McpHarness::start().await;
    let token = h.token(&unique_user_id("origin"));
    let status = h.inner.client
        .post(format!("http://{}/mcp", h.inner.addr))
        .header("accept", "application/json, text/event-stream")
        .header("origin", "https://evil.example")
        .bearer_auth(&token).json(&initialize()).send().await.unwrap().status();
    assert_eq!(status, 403);
}

#[tokio::test]
async fn without_mcp_resource_there_is_no_mcp_and_no_metadata() {
    let mock = MockIssuer::start().await;
    let (addr, _server) = spawn_app(test_config(mock.base_url(), AUDIENCE, None)).await;
    let client = reqwest::Client::new();
    for path in ["/mcp", "/.well-known/oauth-protected-resource/mcp"] {
        let status = client.get(format!("http://{addr}{path}")).send().await.unwrap().status();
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
        statuses.push(h.rpc(Some("not-a-token"), initialize()).await.status().as_u16());
    }
    assert!(statuses.contains(&401));
    assert!(statuses.contains(&429), "300 bad tokens must hit the per-IP limit");
}
```

Run `cargo test --test mcp_auth` → FAIL (does not compile / 404).

- [ ] **Step 6: Implement `mcp/limits.rs`.**

```rust
//! Rate limits for `/mcp`. Claude's requests for every user arrive from a
//! few shared addresses, so the per-IP limit of the other routes would
//! throttle all users together: a verified caller is limited by `sub`, and
//! only a missing or invalid token by address.

use std::net::IpAddr;
use std::num::NonZeroU32;

use governor::{DefaultKeyedRateLimiter, Quota, RateLimiter};

const PER_USER_PER_SECOND: u32 = 10;
const PER_USER_BURST: u32 = 60;
const BAD_TOKEN_PER_SECOND: u32 = 10;
const BAD_TOKEN_BURST: u32 = 100;

pub struct Limits {
    users: DefaultKeyedRateLimiter<String>,
    addresses: DefaultKeyedRateLimiter<IpAddr>,
}

fn quota(per_second: u32, burst: u32) -> Quota {
    Quota::per_second(NonZeroU32::new(per_second).expect("non-zero"))
        .allow_burst(NonZeroU32::new(burst).expect("non-zero"))
}

impl Limits {
    pub fn new() -> Limits {
        Limits {
            users: RateLimiter::keyed(quota(PER_USER_PER_SECOND, PER_USER_BURST)),
            addresses: RateLimiter::keyed(quota(BAD_TOKEN_PER_SECOND, BAD_TOKEN_BURST)),
        }
    }
    pub fn user_allowed(&self, sub: &str) -> bool {
        self.users.check_key(&sub.to_string()).is_ok()
    }
    pub fn address_allowed(&self, ip: IpAddr) -> bool {
        self.addresses.check_key(&ip).is_ok()
    }
    /// Forgets keys that are back to a full bucket; run once a minute so
    /// the maps do not grow with every user ever seen.
    pub fn sweep(&self) {
        self.users.retain_recent();
        self.addresses.retain_recent();
    }
}

impl Default for Limits {
    fn default() -> Self {
        Self::new()
    }
}
```

- [ ] **Step 7: Implement `mcp/metadata.rs`.**

```rust
//! RFC 9728 Protected Resource Metadata: tells an MCP client which
//! authorization server issues tokens for this resource. Public.

use axum::extract::State;
use axum::Json;
use serde_json::{json, Value};

use crate::AppState;

pub async fn protected_resource(State(state): State<AppState>) -> Json<Value> {
    let mcp = state.mcp.as_ref().expect("routed only when MCP is on");
    Json(json!({
        "resource": mcp.resource,
        "authorization_servers": [state.oidc_issuer],
        "bearer_methods_supported": ["header"],
        // v1 has no permissions: the audience alone scopes the token.
        "scopes_supported": [],
    }))
}
```

Add `pub oidc_issuer: String` to `AppState` (from `config.oidc_issuer`).

- [ ] **Step 8: Implement `mcp/auth.rs`.**

```rust
//! The gate in front of `/mcp`: a Logto access token whose audience is
//! `MCP_RESOURCE` (never the sync API's), then the per-user rate limit.
//! Missing or invalid: `401` with the `WWW-Authenticate` challenge the MCP
//! spec requires, naming the metadata document. Issuer unreachable: `503`,
//! as on every other route.

use std::net::{IpAddr, SocketAddr};

use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

use crate::auth::oidc::AuthError;
use crate::AppState;

/// The verified caller: the token's `sub`. Inserted into the request's
/// extensions for the tool handlers.
#[derive(Clone, Debug)]
pub struct McpUser(pub String);

pub async fn require_token(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    mut request: Request,
    next: Next,
) -> Response {
    let mcp = state.mcp.clone().expect("routed only when MCP is on");
    let token = bearer(request.headers());
    let verified = match token {
        Some(token) => mcp.verifier.verify(token).await,
        None => Err(AuthError::Missing),
    };
    match verified {
        Ok(sub) => {
            if !mcp.limits.user_allowed(&sub) {
                return too_many();
            }
            request.extensions_mut().insert(McpUser(sub));
            next.run(request).await
        }
        Err(AuthError::Upstream(reason)) => {
            tracing::error!(reason = %reason, "mcp: could not verify the token");
            (StatusCode::SERVICE_UNAVAILABLE, [(header::RETRY_AFTER, "30")],
             Json(json!({"error": "could not verify the token; try again shortly"}))).into_response()
        }
        Err(_) => {
            let ip = client_ip(request.headers(), peer, state.trust_proxy_header);
            if !mcp.limits.address_allowed(ip) {
                return too_many();
            }
            let challenge = format!("Bearer resource_metadata=\"{}\"", mcp.metadata_url);
            let mut response = (StatusCode::UNAUTHORIZED,
                Json(json!({"error": "sign in to use this MCP server"}))).into_response();
            response.headers_mut().insert(
                header::WWW_AUTHENTICATE,
                HeaderValue::from_str(&challenge).expect("the metadata URL is a valid header value"),
            );
            response
        }
    }
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    scheme.eq_ignore_ascii_case("bearer").then_some(token.trim())
}

/// The proxy-forwarded address when `TRUST_PROXY_HEADER` is on (first
/// `X-Forwarded-For` entry), else the TCP peer.
fn client_ip(headers: &HeaderMap, peer: SocketAddr, trust_proxy: bool) -> IpAddr {
    if trust_proxy {
        if let Some(ip) = headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(',').next())
            .and_then(|v| v.trim().parse().ok())
        {
            return ip;
        }
    }
    peer.ip()
}

fn too_many() -> Response {
    (StatusCode::TOO_MANY_REQUESTS, Json(json!({"error": "too many requests; slow down"})))
        .into_response()
}
```

Note `metadata_url` is built from the **resource's** origin: for `https://api.example.com/mcp` it is `https://api.example.com/.well-known/oauth-protected-resource/mcp` (RFC 9728 inserts the well-known segment between host and path). Compute it once in `McpState::new` with `reqwest::Url`: origin + `/.well-known/oauth-protected-resource` + resource path. Unit-test that function in `mod.rs` (`metadata_url_for("https://api.example.com/mcp") == "https://api.example.com/.well-known/oauth-protected-resource/mcp"`).

- [ ] **Step 9: Implement `mcp/server.rs` (no tools yet) and `mcp/mod.rs`.**

`server.rs`:

```rust
//! The MCP tools. One `Tools` value per request (the service is stateless);
//! each tool reads the caller from the request parts the auth gate filled.

use std::sync::Arc;

use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::*;
use rmcp::service::RequestContext;
use rmcp::{tool, tool_handler, tool_router, ErrorData as McpError, RoleServer, ServerHandler};
use sqlx::PgPool;

use super::auth::McpUser;
use crate::schema::Columns;

#[derive(Clone)]
pub struct Tools {
    pub pool: PgPool,
    pub columns: Arc<Columns>,
}

/// The verified caller's `sub`. The gate guarantees it; its absence is a
/// wiring bug, answered as an internal error rather than trusting anyone.
pub fn user(ctx: &RequestContext<RoleServer>) -> Result<String, McpError> {
    ctx.extensions
        .get::<axum::http::request::Parts>()
        .and_then(|parts| parts.extensions.get::<McpUser>())
        .map(|user| user.0.clone())
        .ok_or_else(|| McpError::internal_error("the request carries no verified user", None))
}

#[tool_router]
impl Tools {}

const INSTRUCTIONS: &str = "Time tracking: clients, projects, tasks, timers and tracked time of the signed-in user. Ids come from the list tools. Times are ISO 8601; durations are given in minutes and as h:mm.";

#[tool_handler]
impl ServerHandler for Tools {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(
                Implementation::new(env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION"))
                    .with_title("Time tracker"),
            )
            .with_instructions(INSTRUCTIONS)
    }
}
```

(If `Implementation::with_title` does not exist in rmcp 3.5.1, set the `title` field directly: `let mut info = Implementation::new(..); info.title = Some("Time tracker".into());`. Remove the unused `Parameters` import until Task 3 adds tools, or `cargo clippy -D warnings` fails.)

`mod.rs`:

```rust
//! The hosted MCP server: AI clients (Claude) use the signed-in user's data
//! through the same write path as the apps. See
//! docs/superpowers/specs/2026-10-10-mcp-server-design.md.

pub mod auth;
pub mod limits;
pub mod metadata;
pub mod server;

use std::sync::Arc;
use std::time::Duration;

use axum::routing::get;
use axum::Router;
use rmcp::transport::streamable_http_server::session::never::NeverSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};

use crate::auth::oidc::Verifier;
use crate::AppState;

/// The device id the AI's writes and running entries carry. Mirrored in
/// `src/sync/assistant.ts`; `tests/assistant_device_id.rs` keeps them equal.
pub const ASSISTANT_DEVICE_ID: &str = "ai-assistant";

pub struct McpState {
    pub resource: String,
    pub metadata_url: String,
    pub verifier: Verifier,
    pub limits: limits::Limits,
}

pub fn metadata_url_for(resource: &str) -> String { /* origin + well-known + path, see Step 8 */ }

/// The MCP routes, or none when `MCP_RESOURCE` is unset.
pub fn routes(state: &AppState) -> Option<Router<AppState>> {
    let mcp = state.mcp.as_ref()?;
    let host = reqwest::Url::parse(&mcp.resource).ok()?;
    let authority = match host.port() {
        Some(port) => format!("{}:{port}", host.host_str()?),
        None => host.host_str()?.to_string(),
    };
    let tools = server::Tools { pool: state.pool.clone(), columns: state.columns.clone() };
    let service = StreamableHttpService::new(
        move || Ok(tools.clone()),
        Arc::new(NeverSessionManager::default()),
        StreamableHttpServerConfig::default()
            .with_legacy_session_mode(false)
            .with_json_response(true)
            .with_allowed_hosts([authority])
            .with_allowed_origins(state.cors_allowed_origins.clone())
            .enforce_origin_validation(),
    );
    let gated = Router::new()
        .nest_service("/mcp", service)
        .layer(axum::middleware::from_fn_with_state(state.clone(), auth::require_token));
    Some(
        Router::new()
            .route("/.well-known/oauth-protected-resource/mcp", get(metadata::protected_resource))
            .route("/.well-known/oauth-protected-resource", get(metadata::protected_resource))
            .merge(gated),
    )
}

/// Background work: the banker (Task 7) and the rate-limit sweep.
pub fn spawn_background(state: &AppState) {
    let Some(mcp) = state.mcp.clone() else { return };
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            mcp.limits.sweep();
        }
    });
}
```

The metadata routes go into the per-IP governed group; `/mcp` does not. In `app.rs::router`, take `crate::mcp::routes(&state)` before `with_state`: merge the two metadata routes into `other_routes` (so they share the default timeout and the per-IP limit) and merge the gated `/mcp` router, with its own `TimeoutLayer` of `DEFAULT_TIMEOUT`, next to `/health` outside `governed`. Simplest shape: make `routes` return `(Router<AppState> /*metadata*/, Router<AppState> /*gated mcp*/)` and merge each where it belongs.

In `lib.rs::build_state`: when `config.mcp_resource` is `Some(resource)`, build `McpState { verifier: Verifier::new(config.oidc_issuer.clone(), resource.clone(), config.oidc_fetch_base.clone(), auth::oidc::default_http_client()), metadata_url: mcp::metadata_url_for(&resource), limits: Limits::new(), resource }`; else `tracing::info!("MCP_RESOURCE is not set: the MCP endpoint for AI assistants is off")`. In `serve`, call `mcp::spawn_background(&state)` before building the router (not in `test_support::spawn_app`: tests drive the banker directly).

- [ ] **Step 10: Run** `cargo test --test mcp_auth` → all PASS; `cargo test` (whole suite) → PASS; clippy and fmt clean. If the Host check refuses the tests' `127.0.0.1:<port>` requests, check the authority string first.

- [ ] **Step 11: Document the variable** in `server/README.md`'s environment table: `MCP_RESOURCE` — "The MCP endpoint's address for AI assistants, e.g. `https://api.example.com/mcp`. Also the audience of the tokens AI clients bring, so it must equal the Logto API resource identifier exactly. Unset turns the endpoint off." Add `MCP_RESOURCE: ${MCP_RESOURCE:-http://localhost:8080/mcp}` to the `api` service in `docker-compose.yml` with a one-line comment.

- [ ] **Step 12: Commit** `feat(server): MCP endpoint behind Logto sign-in, with its metadata document`.

---

### Task 2: Time, ids and the credit rule

**Files:**

- Create: `server/src/mcp/clock.rs` (with `#[cfg(test)] mod tests`)
- Modify: `server/src/mcp/mod.rs` (`pub mod clock;`)

**Interfaces:**

- Produces: `clock::iso(t: DateTime<Utc>) -> String`; `clock::parse(s: &str) -> Option<DateTime<Utc>>`; `clock::new_id() -> String`; `clock::speed_for(n: usize) -> f64`; `clock::credited_ms(duration_ms: i64, heartbeat_at: Option<&str>, start_time: &str, now: DateTime<Utc>, n: usize) -> i64`; `clock::hm(ms: i64) -> String` (`"1:05"`, `"0:00"`, `"12:30"`); `clock::minutes(ms: i64) -> i64` (rounded); `clock::day_range(from: NaiveDate, to: NaiveDate, tz: chrono_tz::Tz) -> (String, String)` (ISO bounds `[from 00:00 in tz, to+1 00:00 in tz)` as UTC strings); `clock::local_date(iso: &str, tz: Tz) -> Option<NaiveDate>`; `clock::in_zone(iso: &str, tz: Tz) -> String` (RFC 3339 with offset, seconds precision).

- [ ] **Step 1: Write failing unit tests** in `clock.rs`:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{NaiveDate, TimeZone};

    fn at(s: &str) -> DateTime<Utc> { parse(s).unwrap() }

    #[test]
    fn timestamps_look_exactly_like_the_apps() {
        let t = Utc.with_ymd_and_hms(2026, 10, 10, 9, 5, 7).unwrap()
            + chrono::Duration::milliseconds(42);
        assert_eq!(iso(t), "2026-10-10T09:05:07.042Z");
    }

    #[test]
    fn ids_are_lowercase_uuid_v4() {
        let id = new_id();
        assert_eq!(id.len(), 36);
        assert_eq!(id, id.to_lowercase());
        assert_eq!(&id[14..15], "4");
    }

    #[test]
    fn one_or_no_timer_runs_at_full_speed_and_n_share_equally() {
        assert_eq!(speed_for(0), 1.0);
        assert_eq!(speed_for(1), 1.0);
        assert_eq!(speed_for(3), 1.0 / 3.0);
    }

    #[test]
    fn credit_adds_the_time_since_the_last_heartbeat_at_the_shared_speed() {
        let now = at("2026-10-10T10:01:00.000Z");
        // banked 30 s, last beat 60 s ago, two timers running: 30 + 60/2
        assert_eq!(credited_ms(30_000, Some("2026-10-10T10:00:00.000Z"), "2026-10-10T09:00:00.000Z", now, 2), 60_000);
        // never banked: counts from the start
        assert_eq!(credited_ms(0, None, "2026-10-10T10:00:00.000Z", now, 1), 60_000);
        // a heartbeat in the future never subtracts
        assert_eq!(credited_ms(5_000, Some("2026-10-10T10:02:00.000Z"), "2026-10-10T09:00:00.000Z", now, 1), 5_000);
    }

    #[test]
    fn hours_and_minutes() {
        assert_eq!(hm(0), "0:00");
        assert_eq!(hm(65 * 60_000), "1:05");
        assert_eq!(hm(59_999), "0:01");      // rounded to the nearest minute
        assert_eq!(minutes(89_999), 1);
    }

    #[test]
    fn a_day_range_uses_the_zones_real_midnights_across_dst() {
        let tz: chrono_tz::Tz = "Europe/Berlin".parse().unwrap();
        let d = NaiveDate::from_ymd_opt(2026, 10, 25).unwrap(); // clocks go back: 25 hours
        assert_eq!(day_range(d, d, tz),
            ("2026-10-24T22:00:00.000Z".to_string(), "2026-10-25T23:00:00.000Z".to_string()));
    }

    #[test]
    fn an_entry_belongs_to_the_local_day_it_started() {
        let tz: chrono_tz::Tz = "Europe/Berlin".parse().unwrap();
        assert_eq!(local_date("2026-10-09T22:30:00.000Z", tz), NaiveDate::from_ymd_opt(2026, 10, 10));
    }
}
```

Run `cargo test --lib mcp::clock` → FAIL.

- [ ] **Step 2: Implement.** `iso` = `t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()`. `parse` = `DateTime::parse_from_rfc3339(s).ok().map(|t| t.with_timezone(&Utc))`. `new_id` = `uuid::Uuid::new_v4().to_string()`. `credited_ms`: `let since = parse(heartbeat_at.unwrap_or(start_time)).unwrap_or(now); let elapsed = (now - since).num_milliseconds().max(0) as f64; duration_ms + (elapsed * speed_for(n)).round() as i64`. `hm`: round to minutes, `format!("{}:{:02}", m / 60, m % 60)`. `day_range`: `tz.from_local_datetime(&date.and_hms_opt(0,0,0).unwrap()).earliest()` (falls back to `.latest()`), converted to UTC with `iso`; end uses `to + 1 day`. `in_zone`: `parse(iso)?.with_timezone(&tz).to_rfc3339_opts(SecondsFormat::Secs, false)`.

- [ ] **Step 3: Run** → PASS. **Commit** `feat(server): timestamps, ids and the 1/N credit rule for MCP`.

---

### Task 3: The write helper and the three list tools

**Files:**

- Create: `server/src/mcp/writes.rs`, `server/src/mcp/reads.rs`, `server/src/mcp/answer.rs`
- Modify: `server/src/mcp/server.rs` (tools), `server/src/mcp/mod.rs`
- Create: `server/tests/mcp_lists.rs`
- Modify: `server/.sqlx/` (regenerated)

**Interfaces:**

- Consumes: `apply::{apply_op, OpContext, OpResult, UploadOp}`, `clock::*`.
- Produces:
  - `answer::ToolError` (enum: `NotFound(&'static str)` → "No {thing} with that id in your account.", `Refused(String)` → the sentence as given, `Database(sqlx::Error)` → logged with `tracing::error!`, shown as "Could not complete that; please try again."); `answer::ok(value: serde_json::Value) -> Result<CallToolResult, McpError>` (pretty JSON text, `isError: false`); `answer::fail(err: ToolError) -> Result<CallToolResult, McpError>` (`CallToolResult::error`); `impl From<sqlx::Error> for ToolError`.
  - `writes::Writer::new(user_id: &str, columns: &Columns) -> Writer` (client id `ai-assistant:<uuid>`), `Writer::put(&mut self, conn: &mut PgConnection, table: &str, id: &str, data: Value) -> Result<(), ToolError>`, `Writer::patch(...)` (same signature). Each runs `apply_op` with `OpContext { user_id, device_id: ASSISTANT_DEVICE_ID, client_id, columns }` and op ids 1, 2, 3…; `Applied` → `Ok`, `Ignored(reason)`/`Rejected{reason,..}` → `Err(ToolError::Refused(format!("The change was not saved: {reason}.")))`, `Err(sqlx)` → `Err(Database)`.
  - `reads` functions (all take `&mut PgConnection` or `&PgPool` and `user_id`): `clients(user, include_archived) -> Vec<ClientRow>`, `projects(user, client_id: Option<&str>, include_archived) -> Vec<ProjectRow>`, `tasks(user, filter: &TaskFilter) -> Vec<TaskRow>`, `task(user, id) -> Option<TaskRow>`, `project(user, id) -> Option<ProjectRow>`, `running_task_ids(user) -> HashSet<String>`. Rows are `#[derive(serde::Serialize)]` structs.

- [ ] **Step 1: Failing tests** `server/tests/mcp_lists.rs`. Seed through the real upload path (a device of the same user), so the rows are exactly what apps write:

```rust
mod common;

use common::mcp::McpHarness;
use common::unique_user_id;
use common::upload::{new_id, put};
use serde_json::json;

/// A client "Acme" with an active project "Website" and an archived one,
/// a deleted project, and in "Website" an open task, a done task and a
/// deleted task. Returns (client, website, archived, deleted_project, open, done).
async fn seed(h: &McpHarness, user: &str) -> (String, String, String, String, String, String) {
    let dev = h.inner.device(user, "desk");
    let (client, website, archived, gone) = (new_id("client"), new_id("project"), new_id("project"), new_id("project"));
    let (open, done, deleted) = (new_id("task"), new_id("task"), new_id("task"));
    let t = "2026-10-01T08:00:00.000Z";
    h.inner.upload_ok(&dev, json!([
        put(1, "clients", &client, json!({"workspace_id": dev.workspace, "name": "Acme", "color": "#000", "created_at": t, "updated_at": t})),
        put(2, "projects", &website, json!({"workspace_id": dev.workspace, "client_id": client, "name": "Website", "color": "#000", "created_at": t, "updated_at": t})),
        put(3, "projects", &archived, json!({"workspace_id": dev.workspace, "client_id": client, "name": "Old", "color": "#000", "archived": 1, "created_at": t, "updated_at": t})),
        put(4, "projects", &gone, json!({"workspace_id": dev.workspace, "client_id": client, "name": "Gone", "color": "#000", "created_at": t, "updated_at": t, "deleted_at": t})),
        put(5, "tasks", &open, json!({"project_id": website, "title": "Write invoice", "created_at": t, "updated_at": t})),
        put(6, "tasks", &done, json!({"project_id": website, "title": "Old invoice", "done": 1, "created_at": t, "updated_at": t})),
        put(7, "tasks", &deleted, json!({"project_id": website, "title": "Deleted", "created_at": t, "updated_at": t, "deleted_at": t})),
    ])).await;
    (client, website, archived, gone, open, done)
}
```

(Check `tests/common/upload.rs` for the exact op-builder names — `put(op_id, table, id, data)`, `new_id(label)`, `Harness::upload_ok(&Device, Value)`; adapt to what exists, keeping the data above.)

Tests (each asserts on `answer.json`):

- `list_clients_shows_only_the_callers_clients` — two users each seeded; user A's `list_clients` contains "Acme" with A's client id exactly once and not B's id.
- `archived_projects_show_only_when_asked` — default `list_projects` has "Website" only; with `{"include_archived": true}` it has "Website" and "Old"; never "Gone".
- `list_projects_filters_by_client` — `{"client_id": <client>}` returns its projects; a client id of another user returns `[]`.
- `list_tasks_defaults_to_open_tasks` — returns "Write invoice", not "Old invoice", not "Deleted".
- `list_tasks_filters_by_status_project_and_search` — `{"status": "done"}` → "Old invoice"; `{"status": "all"}` → contains both; `{"search": "WRITE"}` → "Write invoice" (case-insensitive); `{"project_id": <gone>}` → `[]`.
- `list_tasks_says_which_task_is_running` — upload a running entry for the open task (`owner_device_id: dev.device_id`, `end_time` null); its row has `"running": true`, the other `false`.
- `tasks_of_a_deleted_project_never_show_and_tasks_of_an_archived_one_do` — the seed also puts a task "In gone" in project "Gone" and a task "In old" in the archived project "Old". `list_tasks {"status": "all"}` never contains "In gone" (nor with `{"project_id": <gone>}`); `{"project_id": <archived>}` returns "In old" (the spec hides only deleted parents; archiving a project does not hide its tasks when asked for that project).
- `list_tasks_caps_the_limit` — `{"limit": 0}` and `{"limit": 1000}` answer `isError: true` with a sentence naming the 1–200 range.

Each task row: `{"id", "title", "project_id", "project", "client", "done", "parent_id", "running"}`. Each project row: `{"id", "name", "client_id", "client", "archived"}`. Each client row: `{"id", "name", "archived"}`. Lists are ordered by name (tasks: by the app's order `sort_order, created_at, id`).

Run `cargo test --test mcp_lists` → FAIL.

- [ ] **Step 2: Implement `answer.rs`, `writes.rs`, `reads.rs`** per the interfaces. SQL for tasks (macro, with `ILIKE` escaping `%`/`_` in the search):

```sql
SELECT t.id, t.title, t.project_id, p.name AS project, c.name AS "client?", t.done, t.parent_id,
       EXISTS (SELECT 1 FROM time_entries e WHERE e.user_id = $1 AND e.task_id = t.id
               AND e.end_time IS NULL AND e.deleted_at IS NULL) AS "running!"
FROM tasks t
JOIN projects p ON p.id = t.project_id AND p.user_id = $1 AND p.deleted_at IS NULL
LEFT JOIN clients c ON c.id = p.client_id AND c.user_id = $1 AND c.deleted_at IS NULL
WHERE t.user_id = $1 AND t.deleted_at IS NULL
  AND ($2::text IS NULL OR t.project_id = $2)
  AND ($3::bigint IS NULL OR t.done = $3)
  AND ($4::text IS NULL OR t.title ILIKE '%' || $4 || '%' ESCAPE '\')
ORDER BY t.sort_order, t.created_at, t.id
LIMIT $5
```

Every join repeats `user_id = $1`: ids are unique across users in practice, but the guard costs nothing and makes isolation independent of that.

- [ ] **Step 3: Add the tools** to `server.rs` with `schemars` parameter structs. Descriptions are written for the model and say what is returned:

```rust
#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct ListTasks {
    /// Only tasks of this project (an id from list_projects).
    pub project_id: Option<String>,
    /// "open" (default), "done" or "all".
    pub status: Option<String>,
    /// Case-insensitive text the title must contain.
    pub search: Option<String>,
    /// At most this many tasks, 1–200; default 50.
    pub limit: Option<i64>,
}

#[tool(description = "List the user's tasks with their project and client, and whether each is running. Defaults to open tasks, at most 50.")]
async fn list_tasks(&self, Parameters(args): Parameters<ListTasks>, ctx: RequestContext<RoleServer>) -> Result<CallToolResult, McpError> {
    let user = user(&ctx)?;
    match self.list_tasks_for(&user, args).await {
        Ok(value) => answer::ok(value),
        Err(err) => answer::fail(err),
    }
}
```

Same pattern for `list_clients(include_archived?)` and `list_projects(client_id?, include_archived?)`. An unknown `status` is `ToolError::Refused("status must be open, done or all.")`.

- [ ] **Step 4: Regenerate `.sqlx`**, run `cargo test --test mcp_lists` → PASS, full suite, clippy, fmt. **Commit** `feat(server): MCP tools to list clients, projects and tasks`.

---

### Task 4: `create_task` and `rename_task`

**Files:**

- Create: `server/src/mcp/tasks.rs`
- Modify: `server/src/mcp/server.rs`, `server/src/mcp/mod.rs`, `server/.sqlx/`
- Create: `server/tests/mcp_tasks.rs`

**Interfaces:**

- Consumes: `Writer`, `reads::{project, task}`, `clock::{iso, new_id}`, `ToolError`.
- Produces: `tasks::create(pool, columns, user, project_id, title, notes) -> Result<Value, ToolError>`, `tasks::rename(pool, columns, user, task_id, title) -> Result<Value, ToolError>`, `tasks::set_done_flag(conn, writer, task_id, done: bool, now) -> Result<(), ToolError>` (the bare PATCH, reused by Task 5).

- [ ] **Step 1: Failing tests** `server/tests/mcp_tasks.rs` (reuse a seed like Task 3's — put it in `tests/common/mcp.rs` as `pub async fn seed_catalog(h, user) -> Catalog` with named fields `client, website, archived, gone, open, done, device` so Tasks 3–6 share it; move Task 3's `seed` there in this task):

- `create_task_writes_the_row_the_app_writes` — project with `hourly_rate_cents: 9000` on the project and an existing task with `sort_order: 5`; call `create_task {project_id, title: "  New thing  ", notes: "n"}`; read the row back (`h.inner.row("tasks", id)`): `title == "New thing"` (trimmed), `notes == "n"`, `done == 0`, `billable == 1`, `estimate_minutes` null, `parent_id` null, `sort_order == 4`, `hourly_rate_cents == 9000`, `created_at == updated_at`, both matching `^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$`, `user_id == user`. And the change log has one `applied` row with `device_id = 'ai-assistant'` and `client_id LIKE 'ai-assistant:%'`.
- `create_task_snapshots_the_clients_rate_when_the_project_has_none` — client rate 7000, project rate null → task rate 7000.
- `create_task_refuses_archived_deleted_and_foreign_projects` — each answers `isError` and no task row with that title exists.
- `create_task_refuses_an_empty_title` — `"   "` → `isError`, nothing written.
- `rename_task_changes_only_the_title` — rename the open task; title changes, `notes`/`done` untouched, change log `previous` holds the old title.
- `rename_task_refuses_another_users_task` — `isError: true`, text `"No task with that id in your account."`, the row's title unchanged.

- [ ] **Step 2: Implement** `tasks::create` in one transaction: `reads::project` (must exist, not deleted, `archived = 0`, else `NotFound("project")` / `Refused("That project is archived; unarchive it in the app first.")`), title trimmed and 1–500 chars, `sort_order = COALESCE(MIN(sort_order), 1) - 1` over the project's tasks (same as the app, including deleted ones — `src/storage/sql/tasks.ts::insertTask` does not filter them), rate `COALESCE(p.hourly_rate_cents, c.hourly_rate_cents)`, then `writer.put("tasks", id, json!({"project_id", "title", "estimate_minutes": null, "billable": 1, "done": 0, "notes", "sort_order", "hourly_rate_cents", "created_at": now, "updated_at": now, "deleted_at": null}))`. Answer: `{"task": {id, title, project_id, project}}`. `rename`: `reads::task` → `writer.patch("tasks", id, json!({"title", "updated_at": now}))`; answer `{"task": {id, title}}`.

- [ ] **Step 3: Tools** `create_task(project_id, title, notes?)` — description "Create a task at the top of a project. Returns the new task's id." — and `rename_task(task_id, title)`.

- [ ] **Step 4: Run, regenerate `.sqlx`, full suite, clippy, fmt. Commit** `feat(server): MCP tools to create and rename tasks`.

---

### Task 5: Timers — start, stop, stop all, what runs, and done

**Files:**

- Create: `server/src/mcp/timers.rs`
- Modify: `server/src/mcp/server.rs`, `server/src/mcp/tasks.rs` (`set_done`), `server/src/mcp/mod.rs`, `server/.sqlx/`
- Create: `server/tests/mcp_timers.rs`

**Interfaces:**

- Consumes: `Writer`, `clock::*`, `ASSISTANT_DEVICE_ID`, `tasks::set_done_flag`.
- Produces:
  - `timers::RunningEntry { id, task_id, start_time: String, duration_ms: i64, owner_device_id: Option<String>, heartbeat_at: Option<String>, note: String }`.
  - `timers::lock_running(conn, user) -> Result<Vec<RunningEntry>, sqlx::Error>` — `SELECT … FROM time_entries WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL ORDER BY start_time FOR UPDATE`.
  - `timers::bank_own(conn, writer, running: &[RunningEntry], now) -> Result<(), ToolError>` — for each entry owned by `ASSISTANT_DEVICE_ID`: PATCH `{duration_ms: credited_ms(.., n = running.len()), heartbeat_at: iso(now), updated_at: iso(now)}`.
  - `timers::stop_entry(conn, writer, entry, n, now) -> Result<Stopped, ToolError>` where `Stopped { task_id, task_title, credited_ms }` — PATCH `{end_time: now, duration_ms: credited_ms(.., n), owner_device_id: null, heartbeat_at: null, updated_at: now}`.
  - `timers::start(pool, columns, user, task_id, note, keep_others) -> Result<Value, ToolError>`, `timers::stop_task(pool, columns, user, task_id) -> Result<Value, ToolError>`, `timers::stop_all(pool, columns, user) -> Result<Value, ToolError>`, `timers::running(pool, user, now) -> Result<Value, ToolError>`, and `timers::stop_task_in(conn, writer, user, task_id, running, now) -> Result<Vec<Stopped>, ToolError>` (used by `set_done`).

Every mutating function: begin a transaction, `lock_running`, `bank_own` at the **old** N, mutate, commit. All "now" values come from one `Utc::now()` taken after the lock.

- [ ] **Step 1: Failing tests** `server/tests/mcp_timers.rs`. Seed running entries through a device upload with a heartbeat in the past so credit is measurable; durations are checked against bounds computed from the test's own clock (`before`/`after` around the call), never exact values:

```rust
/// A running entry for `task`, owned by `dev`, banked `banked_ms` at a
/// heartbeat `ago` seconds before now.
fn running(op: i64, dev: &Device, id: &str, task: &str, banked_ms: i64, ago: i64) -> Value {
    let beat = iso(Utc::now() - Duration::seconds(ago));
    put(op, "time_entries", id, json!({"task_id": task, "start_time": iso(Utc::now() - Duration::hours(1)),
        "duration_ms": banked_ms, "created_at": beat, "updated_at": beat,
        "owner_device_id": dev.device_id, "heartbeat_at": beat}))
}
```

(`iso` here is a local copy in the test — tests must not depend on the code under test for their expectations.)

Tests:

- `start_timer_opens_an_entry_owned_by_the_assistant` — one new row for the task: `end_time` null, `duration_ms == 0`, `owner_device_id == "ai-assistant"`, `heartbeat_at == start_time == created_at`; answer `{"started": {task_id, task, started_at}, "stopped": [], "break_ended": false}`.
- `start_timer_stops_every_other_timer_with_its_shared_credit` — two device entries on tasks A and B, each banked 10 000 ms, heartbeat 60 s ago; start C. Both A and B stopped (`end_time` set, owner and heartbeat null), each `duration_ms` within `[10_000 + 30_000 − 1_000, 10_000 + (60+elapsed)/2 s + 1_000]` (N = 2 before the start); answer's `stopped` names both titles with minutes.
- `keep_others_running_starts_alongside` — A running on a device; `start_timer {task_id: C, keep_others_running: true}` → A still running and untouched; C running.
- `starting_a_running_task_opens_no_second_entry` — A running on a device; `start_timer {task_id: A}` → still exactly one open entry for A, answer says it was already running (`"already_running": true`); with `keep_others_running: true` too.
- `start_timer_ends_a_running_break_and_reopens_a_done_task` — a running break (`breaks` row, `end_time` null) and the done task; after start: break has `end_time`, task `done == 0`, answer `"break_ended": true`.
- `the_assistants_own_running_entries_are_banked_at_the_old_share_before_a_change` — start A by MCP; set its `heartbeat_at` 60 s back directly in SQL (`UPDATE time_entries SET heartbeat_at = …`); start B with `keep_others_running` → A's `duration_ms` ≈ 60 000 (N was 1), within ±1 500 ms.
- `stop_timer_stops_that_tasks_entries_on_any_device` — A running on a device with N = 2 (B running too); `stop_timer {task_id: A}` → A stopped with half-speed credit, B untouched; answer lists A.
- `stop_timer_on_a_task_that_is_not_running_says_so` — `isError: false`, `"stopped": []`, text contains "not running".
- `stop_all_timers_stops_everything` — three running (two devices + one MCP) → none open.
- `get_running_timers_reports_credit_and_who_started_it` — one MCP entry and one device entry; answer lists both with `task`, `project`, `started_at`, `minutes`, `started_by` = `"ai_assistant"` / `"app"`.
- `set_task_done_stops_the_tasks_timer_first` — A running; `set_task_done {task_id: A, done: true}` → entry stopped, task `done == 1`; `{done: false}` → `done == 0`.
- `timer_tools_refuse_another_users_task` — start/stop/done on user B's task from user A: `isError`, "No task with that id in your account.", B's rows unchanged.

Run → FAIL.

- [ ] **Step 2: Implement `timers.rs`** per the interfaces. Breaks: `SELECT id, start_time FROM breaks WHERE user_id = $1 AND end_time IS NULL AND deleted_at IS NULL FOR UPDATE`; each gets PATCH `{end_time: max(now, start + 1 ms), updated_at: now}` (as `endFor` in `src/stores/breaks.ts`). Reopen: if the task's `done == 1`, `tasks::set_done_flag(.., false, now)`. Start inserts with `writer.put("time_entries", new_id(), json!({"task_id", "note", "start_time": now, "end_time": null, "duration_ms": 0, "created_at": now, "updated_at": now, "deleted_at": null, "owner_device_id": ASSISTANT_DEVICE_ID, "heartbeat_at": now}))`. Order inside `start`: lock running → bank own (old N) → already-running check → end breaks → reopen → stop others (unless keep, each at the old N) → insert.

- [ ] **Step 3: Tools.** `start_timer` description: "Start tracking time on a task. By default this STOPS every other running timer on the account (in every app) — pass keep_others_running: true to track in parallel instead. Ends a running break and reopens the task if it was done. Returns what it started and what it stopped." `stop_timer(task_id)`, `stop_all_timers()`, `get_running_timers()`, `set_task_done(task_id, done)` ("Marking a task done stops its running timer first, as the app does.").

- [ ] **Step 4: Run, regenerate `.sqlx`, full suite, clippy, fmt. Commit** `feat(server): MCP timer tools, with the server owning the timers it starts`.

---

### Task 6: `get_time_totals`

**Files:**

- Create: `server/src/mcp/totals.rs`
- Modify: `server/src/mcp/server.rs`, `server/src/mcp/mod.rs`, `server/.sqlx/`
- Create: `server/tests/mcp_totals.rs`

**Interfaces:**

- Consumes: `clock::{day_range, local_date, credited_ms, hm, minutes}`, `reads`.
- Produces: `totals::totals(pool, user, args: &TotalsArgs, now) -> Result<Value, ToolError>` with `TotalsArgs { from_date: String, to_date: String, timezone: String, group_by: Option<String> /* task|project|client|day, default project */, project_id: Option<String>, task_id: Option<String> }`.

- [ ] **Step 1: Failing tests** `server/tests/mcp_totals.rs`:
- `totals_group_by_task_project_client_and_day` — finished entries (via device upload, `end_time` set, `duration_ms` fixed): 30 min on task A (project Website) and 15 min on task B (project Other) on 2026-10-05, 60 min on A on 2026-10-06; range 10-05..10-06 in `Europe/Berlin`: by project Website 90, Other 15; by task A 90, B 15; by day 10-05 → 45, 10-06 → 60; `total_minutes == 105`; each group has `minutes` and `hm`.
- `an_entry_counts_on_the_local_day_it_started` — entry starting `2026-10-05T22:30:00.000Z` (00:30 on 10-06 in Berlin): counted for 10-06 in Berlin and for 10-05 in `UTC`.
- `a_dst_day_has_its_real_bounds` — entry at `2026-10-25T22:30:00.000Z` (23:30 Berlin, still 10-25 after the switch): counted on 10-25.
- `running_entries_count_their_credit_so_far` — a device entry banked 10 min, heartbeat 60 s ago, alone → between 11 and 12 minutes.
- `entries_of_deleted_tasks_and_deleted_entries_do_not_count`.
- `filters_by_project_and_task`.
- `bad_input_is_refused_in_words` — unknown timezone, `to_date` before `from_date`, a range over 366 days, malformed date: each `isError` with a sentence naming the field.
- `another_users_time_is_never_counted`.

- [ ] **Step 2: Implement.** One query for entries in `[from, to)` by `start_time` (string comparison, same format as the app), joined to live tasks and projects of the user (`LEFT JOIN clients`), plus `count(*)` of the user's running entries for N. Credit per entry: finished → `duration_ms`; running → `credited_ms(...)`. Group in Rust. Answer: `{"from_date", "to_date", "timezone", "group_by", "total_minutes", "total_hm", "groups": [{"key", "label", "minutes", "hm"}]}` sorted by label (days ascending).

- [ ] **Step 3: Tool** `get_time_totals` — description: "Tracked time between two dates (inclusive, YYYY-MM-DD) in the user's IANA time zone (e.g. Europe/Berlin — always pass the user's zone). An entry counts on the day it started, as in the app. Group by task, project (default), client or day."

- [ ] **Step 4: Run, regenerate `.sqlx`, full suite, clippy, fmt. Commit** `feat(server): MCP tool for tracked time totals`.

---

### Task 7: The banker, its index, and "a stop beats a late heartbeat"

**Files:**

- Create: `server/migrations/0008_running_owner_index.sql`
- Create: `server/src/mcp/banker.rs`
- Modify: `server/src/mcp/mod.rs` (spawn in `spawn_background`), `server/.sqlx/`
- Create: `server/tests/mcp_banker.rs`

**Interfaces:**

- Consumes: `timers::{lock_running, bank_own}`, `Writer`.
- Produces: `banker::beat(pool: &PgPool, columns: &Columns, now: DateTime<Utc>) -> Result<usize, sqlx::Error>` (number of users banked); `banker::BEAT: Duration = 15 s`.

- [ ] **Step 1: Migration.**

```sql
-- Finds the running entries the API itself owns (timers an AI assistant
-- started; owner 'ai-assistant'), which the API banks every 15 s, without
-- scanning every entry.
CREATE INDEX IF NOT EXISTS time_entries_running_owner
  ON time_entries (owner_device_id)
  WHERE end_time IS NULL AND deleted_at IS NULL;
```

- [ ] **Step 2: Failing tests** `server/tests/mcp_banker.rs` (call `sync_api::mcp::banker::beat` directly with a pool and `sync_api::schema::load(&pool)`; pass `now` explicitly):
- `a_beat_banks_the_assistants_entry_at_its_share` — MCP-start A, then a device entry B running; set A's `heartbeat_at` to `now − 60 s` and `duration_ms` 0 in SQL; `beat(now)` → A `duration_ms == 30_000` exactly (N = 2, `now` fixed), `heartbeat_at == iso(now)`; B untouched.
- `a_beat_logs_nothing` — count of A's `sync_change_log` rows unchanged by the beat.
- `a_beat_leaves_device_owned_entries_alone` — a device entry with an old heartbeat keeps its `duration_ms` and `heartbeat_at`.
- `a_beat_after_a_stop_changes_nothing` — MCP-start A; a device stops A through an upload (PATCH `end_time`, `duration_ms: 1234`, owner/heartbeat null); `beat` → A still stopped with `duration_ms == 1234`.
- `a_late_device_heartbeat_after_an_mcp_stop_is_ignored` — device entry A; MCP `stop_timer`; then the device uploads its heartbeat PATCH `{duration_ms: 999999, heartbeat_at, updated_at}` → per-op result `ignored` ("entry already stopped"), row keeps the MCP's duration.
- `a_claimed_entry_is_no_longer_banked` — MCP-start A; a device claims it (PATCH `owner_device_id: dev, heartbeat_at`); `beat` → its `duration_ms`/`heartbeat_at` are what the device wrote.

- [ ] **Step 3: Implement.**

```rust
pub async fn beat(pool: &PgPool, columns: &Columns, now: DateTime<Utc>) -> Result<usize, sqlx::Error> {
    let users = sqlx::query_scalar!(
        "SELECT DISTINCT user_id FROM time_entries \
         WHERE owner_device_id = $1 AND end_time IS NULL AND deleted_at IS NULL",
        ASSISTANT_DEVICE_ID
    ).fetch_all(pool).await?;
    let mut banked = 0;
    for user in users {
        match bank_user(pool, columns, &user, now).await {
            Ok(()) => banked += 1,
            // One user's failure must not stop the others, or the server.
            Err(err) => tracing::warn!(user = %user, error = %err, "banker: could not bank this beat"),
        }
    }
    Ok(banked)
}
```

`bank_user`: begin, `lock_running`, `bank_own`, commit. `spawn_background` adds a loop with `tokio::time::interval(BEAT)` and `MissedTickBehavior::Delay`, calling `beat(&pool, &columns, Utc::now())`, logging an `Err`.

- [ ] **Step 4: Run, regenerate `.sqlx`, full suite (including `schema_consistency`), clippy, fmt. Commit** `feat(server): the API banks the timers an AI assistant started`.

---

### Task 8: "AI assistant" in the apps

**Files:**

- Create: `src/sync/assistant.ts`, `src/sync/assistant.test.ts`
- Modify: `src/components/ChangeHistory.vue` (+ `ChangeHistory.test.ts`), `src/components/player/RunningTimersPop.vue`, `src/components/player/RunningSheet.vue`, `src/components/TaskPlayer.vue` (+ their tests where a `running-elsewhere` test exists), `src/i18n/index.ts`
- Create: `server/tests/assistant_device_id.rs`

**Interfaces:**

- Produces: `ASSISTANT_DEVICE_ID = 'ai-assistant'`; `elsewhereLabelKey(e: Pick<TimeEntry, 'ownerDeviceId'>): 'timer.runningViaAssistant' | 'timer.runningElsewhere'`; `changeAuthorKey(deviceId: string, thisDevice: string | null): 'changeHistory.thisDevice' | 'changeHistory.assistant' | 'changeHistory.otherDevice'`.

- [ ] **Step 1: Failing tests.** `assistant.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { ASSISTANT_DEVICE_ID, changeAuthorKey, elsewhereLabelKey } from './assistant'

describe('assistant labels', () => {
  it('names a timer the AI assistant started', () => {
    expect(elsewhereLabelKey({ ownerDeviceId: ASSISTANT_DEVICE_ID })).toBe(
      'timer.runningViaAssistant',
    )
    expect(elsewhereLabelKey({ ownerDeviceId: 'laptop' })).toBe('timer.runningElsewhere')
    expect(elsewhereLabelKey({ ownerDeviceId: null })).toBe('timer.runningElsewhere')
  })
  it('names who made a change', () => {
    expect(changeAuthorKey('me', 'me')).toBe('changeHistory.thisDevice')
    expect(changeAuthorKey(ASSISTANT_DEVICE_ID, 'me')).toBe('changeHistory.assistant')
    expect(changeAuthorKey('laptop', 'me')).toBe('changeHistory.otherDevice')
  })
})
```

In `ChangeHistory.test.ts` add a record with `deviceId: 'ai-assistant'` and assert the row shows "AI assistant". In the `RunningTimersPop` test (or the nearest existing test of `data-test="running-elsewhere"`) add an entry owned by `'ai-assistant'` and assert "Started by your AI assistant".

`server/tests/assistant_device_id.rs`:

```rust
//! The apps label the AI's timers and changes by this id; the two copies
//! must never drift apart.
#[test]
fn the_apps_assistant_device_id_matches_the_servers() {
    let ts = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/sync/assistant.ts"))
        .expect("reading src/sync/assistant.ts");
    let expected = format!("export const ASSISTANT_DEVICE_ID = '{}'", sync_api::mcp::ASSISTANT_DEVICE_ID);
    assert!(ts.contains(&expected), "src/sync/assistant.ts must contain: {expected}");
}
```

- [ ] **Step 2: Implement** `assistant.ts` (with a comment pointing to `server/src/mcp/mod.rs`), use the keys in the three player components and `ChangeHistory.vue` (`who: t(changeAuthorKey(r.deviceId, device.id))`). i18n: EN `timer.runningViaAssistant: 'Started by your AI assistant'`, `changeHistory.assistant: 'AI assistant'`; DE `'Von deinem KI-Assistenten gestartet'`, `'KI-Assistent'`. Keep `RunningTimersPop.vue`'s local `runsElsewhere` unchanged.

- [ ] **Step 3: Run** `pnpm test`, `pnpm lint`, `cargo test --test assistant_device_id` → PASS. **Commit** `feat: say "AI assistant" for timers and changes the MCP server made`.

---

### Task 9: Settings → Account: "Connect an AI assistant"

**Files:**

- Modify: `server`: nothing.
- Modify: `src-tauri/src/sync/http.rs` (`Api::mcp_resource` + test), `src-tauri/src/sync/controller.rs` (`mcp_resource`), `src-tauri/src/sync/commands.rs` (`sync_mcp_resource`), the Tauri `invoke_handler` list (find with `grep -rn "sync_history" src-tauri/src/lib.rs`)
- Modify: `src/platform/syncBackend.ts`, `src/platform/desktopSyncBackend.ts`, `src/platform/webSyncBackend.ts`, `src/sync/api.ts` (+ its test), `src/sync/controller.ts` (web), any fake `SyncBackend` used by tests (`grep -rn "history:" src --include=*.ts`)
- Modify: `src/config/hosted.ts` (`mcpClientId()`)
- Create: `src/composables/useAiAssistantConnect.ts` (+ `.test.ts`), `src/components/settings/AccountAiAssistant.vue` (+ `.test.ts`)
- Modify: `src/pages/settings/account.vue` (render it when signed in), `src/i18n/index.ts`

**Interfaces:**

- Produces: `SyncBackend.mcpResource(): Promise<string | null>` (the metadata document's `resource`, `null` on 404 or when not signed in; other failures throw); `mcpClientId(): string` (`VITE_<SLUG>_MCP_CLIENT_ID` via `buildEnvName('MCP_CLIENT_ID')`, else the hosted default `HOSTED_MCP_CLIENT_ID = ''`); `useAiAssistantConnect() → { address: Ref<string | null>, clientId: string, visible: ComputedRef<boolean>, load(): Promise<void> }`.

- [ ] **Step 1: Desktop, failing test** in `http.rs` tests using the existing `MockApi`: a mock answering `GET /.well-known/oauth-protected-resource/mcp` with `{"resource": "https://api.example.test/mcp"}` → `Ok(Some(..))`; answering 404 → `Ok(None)`; answering 500 → `Err`. Implement `Api::mcp_resource(&self) -> Result<Option<String>, ApiError>` with `self.send(...)` mapping `ApiError::Refused(404, _)` to `Ok(None)`; controller and command mirror `history` (`sync_mcp_resource(auth, sync) -> R<Option<String>>`). Run `cargo test --manifest-path src-tauri/Cargo.toml mcp_resource`.

- [ ] **Step 2: Web, failing test** in `src/sync/api.test.ts`: `mcpResource()` GETs `/.well-known/oauth-protected-resource/mcp`, returns `resource`; 404 → `null`. Implement in `SyncApi`, the web controller (`mcpResource(session, tokens)` like `history`), and `webSyncBackend` (`null` when there is no runtime). Desktop backend: `mcpResource: () => invoke('sync_mcp_resource')`.

- [ ] **Step 3: Composable, failing test** `useAiAssistantConnect.test.ts` with a fake backend: visible only when `address` is non-null **and** `clientId` is non-empty; `load()` swallows a thrown error into `address = null` (the block simply stays hidden; nothing else on the page depends on it).

- [ ] **Step 4: Component, failing test** `AccountAiAssistant.test.ts`: renders nothing when not visible; when visible shows the heading, the address and client ID in `<code>`, two copy buttons (`data-test="ai-copy-address"`, `data-test="ai-copy-client-id"`) that call `navigator.clipboard.writeText` with the exact strings, the how-to line, and a "Copied" state from `useCopyFeedback`.

- [ ] **Step 5: Implement.** i18n EN under `settings`:

```ts
aiAssistant: 'Connect an AI assistant',
aiAssistantIntro: 'Let Claude see your tasks, start and stop timers and tell you how much time you tracked.',
aiAssistantAddress: 'MCP address',
aiAssistantClientId: 'Client ID',
aiAssistantHowTo: 'In Claude, open Settings → Connectors → Add custom connector. Paste the MCP address, then open Advanced settings and paste the client ID.',
aiAssistantCopy: 'Copy',
aiAssistantCopied: 'Copied',
```

DE:

```ts
aiAssistant: 'KI-Assistenten verbinden',
aiAssistantIntro: 'Claude kann dann deine Aufgaben sehen, Timer starten und stoppen und dir sagen, wie viel Zeit du erfasst hast.',
aiAssistantAddress: 'MCP-Adresse',
aiAssistantClientId: 'Client-ID',
aiAssistantHowTo: 'Öffne in Claude Einstellungen → Konnektoren → Benutzerdefinierten Konnektor hinzufügen. Füge die MCP-Adresse ein, öffne dann die erweiterten Einstellungen und füge die Client-ID ein.',
aiAssistantCopy: 'Kopieren',
aiAssistantCopied: 'Kopiert',
```

`account.vue` renders `<AccountAiAssistant v-if="account.signedIn" />` below `<AccountSignedIn />`. Keep every block within the line limits.

- [ ] **Step 6: Run** `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm format:check`, desktop `cargo test` + clippy + fmt. **Commit** `feat: show the MCP address and client ID in Settings → Account`.

---

### Task 10: Docs, deployment config and the roadmap

**Files:**

- Create: `docs/ai-assistant.md`
- Modify: `docs/logto-setup.md` (section "AI assistants (MCP)"), `docs/deploy-railway.md` (`MCP_RESOURCE`, the Logto step, `VITE_<SLUG>_MCP_CLIENT_ID` for the web build), `docs/sync.md` (section "Timers started by an AI assistant" under "Running timers across devices"), `.railway/railway.ts` (`MCP_RESOURCE: \`${API}/mcp\``on`api`), `README.md`(one line linking`docs/ai-assistant.md`if the README lists docs),`private/FEATURES.md` (not tracked)

- [ ] **Step 1: `docs/ai-assistant.md`** — for users: what Claude can do (the eleven tools in plain words, including "starting a timer stops the others unless you ask to track in parallel"), where the address and client ID are (Settings → Account → Connect an AI assistant), claude.ai / Claude Desktop steps, Claude Code: `claude mcp add --transport http --client-id <client id> --callback-port 33418 <name> <MCP address>`, what happens on first use (Logto sign-in in the browser, the same account as the app), timers started by Claude ("show as Started by your AI assistant; they run until stopped — there is no idle detection; stop them from Claude or any app"), privacy (only your account; the token works only for this endpoint; disconnect in Claude to revoke).
- [ ] **Step 2: `docs/logto-setup.md`** — API resource identifier exactly `MCP_RESOURCE` (local: `http://localhost:8080/mcp`), no permissions; application type **Native**, name "AI assistants", redirect URIs `https://claude.ai/api/mcp/auth_callback` and `http://localhost:33418/callback`; copy its App ID into the build as `VITE_<SLUG>_MCP_CLIENT_ID` (hosted: `src/config/hosted.ts`). Mention CIMD as the future zero-config path.
- [ ] **Step 3: `docs/deploy-railway.md`, `docs/sync.md`, `.railway/railway.ts`** as listed; `sync.md` describes the server-as-device rules from the spec's "Timers: the server is a device" section in the doc's own style (short bullets).
- [ ] **Step 4:** `pnpm format:check`, `pnpm lint`. Add the MCP server to `private/FEATURES.md` (roadmap item 5 "REST API for agents" becomes "API for AI assistants (MCP)", `in progress`, with this branch's pieces ticked) — never linked from tracked files. **Commit** `docs: connecting Claude, the Logto setup and MCP_RESOURCE`.

---

### Task 11: Live check against the local Logto

**Files:**

- Create: `scripts/sync-pair/mcp-check.mjs`
- Modify: `scripts/sync-pair/logto.mjs` (export an `ensureMcp(env, token, resource)` that creates the API resource and the Native "AI assistants (test)" application with both redirect URIs, idempotently), `docs/testing-sync.md` (how to run it)

- [ ] **Step 1:** Run the API from the branch on a free port with MCP on:

```bash
cd /p/knorky/server
PW=$(grep '^POSTGRES_PASSWORD=' ../.env | cut -d= -f2-)
KEY=$(grep '^SYNC_SIGNING_KEY=' ../.env | cut -d= -f2-)
DATABASE_URL="postgres://knorky:$PW@127.0.0.1:5432/knorky" OIDC_ISSUER=http://localhost:3001/oidc \
API_RESOURCE=http://localhost:8080 MCP_RESOURCE=http://localhost:18080/mcp SYNC_SIGNING_KEY="$KEY" \
POWERSYNC_PUBLIC_URL=http://localhost:8090 BIND=127.0.0.1:18080 RUST_LOG=info cargo run
```

(Same database as the compose api, so the test user's real data is visible; the compose api on 8080 keeps running untouched.)

- [ ] **Step 2: Write `mcp-check.mjs`**, modelled on `tokens.mjs`: `prepareLogto` + `ensureMcp`; probe that Logto accepts both redirect URIs (GET `/oidc/auth` with each → `303` to the sign-in page, not an `invalid_redirect_uri` error); fetch `http://localhost:18080/mcp` without a token and follow `WWW-Authenticate` → metadata → `authorization_servers[0]` → its discovery document (the third URL form); run the code flow with PKCE and `resource=http://localhost:18080/mcp` through headless Chrome (`loginAtLogto`), **no `openid` scope**, only `offline_access`; exchange the code; decode the access token and print `aud`, `iss`, `sub`, `scope`; then `initialize`, `tools/list`, `list_projects`, `get_running_timers` with it; and check that the sync API on 8080 refuses this token (`/sync/status` → 401). Print each step as PASS/FAIL and exit non-zero on any FAIL.
- [ ] **Step 3: Run it** (`node scripts/sync-pair/mcp-check.mjs`) and record the output in the PR. If Logto refuses the `localhost:33418` redirect for a Native app, change the docs per the spec (drop Claude Code from v1) and say so. If Logto refuses to issue a JWT without `openid`, add `"openid"` to `scopes_supported` in `metadata.rs` and its test, and re-run.
- [ ] **Step 4: Commit** `test: a live MCP sign-in check against the local Logto`.
