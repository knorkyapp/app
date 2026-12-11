//! Shared test scaffolding. Re-exports `sync_api`'s `test-support` items
//! (enabled for `cargo test` by the self-dependency in
//! `server/Cargo.toml`'s `[dev-dependencies]`) plus the helpers more than
//! one integration test file needs.
//!
//! Each `tests/*.rs` file is its own crate with its own `mod common;`, so
//! any one binary only calls or imports a subset of what's here --
//! `dead_code`/`unused_imports` would otherwise fire on whatever that binary
//! doesn't happen to use.
#![allow(dead_code, unused_imports)]

pub mod banker;
pub mod mcp;
pub mod rest;
pub mod tree;
pub mod upload;

use std::env;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sqlx::PgPool;
use sync_api::auth::oidc::Verifier;
use sync_api::Config;

pub use sync_api::test_support::{spawn_app, spawn_app_on, MockIssuer};

/// The `aud` every test token and `Verifier` in this suite is configured
/// with, unless a test deliberately uses a different one.
pub const AUDIENCE: &str = "https://api.example.test";

/// A well-formed but otherwise unused PKCS#8 P-256 key, base64-encoded —
/// `Config` always requires one, though nothing in these tests mints a
/// PowerSync token with it.
const UNUSED_SIGNING_KEY: &str = "LS0tLS1CRUdJTiBQUklWQVRFIEtFWS0tLS0tDQpNSUdIQWdFQU1CTUdCeXFHU000OUFnRUdDQ3FHU000OUF3RUhCRzB3YXdJQkFRUWdhRlhjUHAzeUo0K0t4OEVuDQo2R1FkUytuTnR1MVhxRkErQ2k5RUxvYWh2Z2VoUkFOQ0FBVGhydVFDakg1N2oxa3pDUzdPRTNxK2E5UVA3TGYzDQpkaXZpMTBuSFJna0YrWGQyQmZlWlR3TXJjdnhvTTNSSnhtT0ZuNTMzLzUwd05tSTQrRDN1N1U3MQ0KLS0tLS1FTkQgUFJJVkFURSBLRVktLS0tLQ0K";

/// `DATABASE_URL`, read once and named clearly wherever a test needs its own
/// connection alongside the app's (e.g. to seed a row before hitting an
/// endpoint that reads it back).
pub fn database_url() -> String {
    env::var("DATABASE_URL")
        .expect("DATABASE_URL must be set to run the sync API's tests (see server/README.md)")
}

/// A `Config` wired to the given issuer/audience/fetch-base, with every
/// other field filled in with a value these tests don't otherwise
/// exercise.
pub fn test_config(issuer: &str, audience: &str, fetch_base: Option<&str>) -> Config {
    Config {
        database_url: database_url(),
        bind: "127.0.0.1:0".to_string(),
        oidc_issuer: issuer.to_string(),
        oidc_fetch_base: fetch_base.map(str::to_string),
        api_resource: audience.to_string(),
        signing_key_pem: UNUSED_SIGNING_KEY.to_string(),
        powersync_public_url: "http://127.0.0.1:8090".to_string(),
        powersync_audience: "powersync".to_string(),
        trust_proxy_header: false,
        cors_allowed_origins: Vec::new(),
        integration_key_secret: None,
        linear_api_url: "http://127.0.0.1:9/unused".to_string(),
        github_api_url: "http://127.0.0.1:9".to_string(),
        ai_api_urls: sync_api::config::AiApiUrls {
            anthropic: "http://127.0.0.1:9".to_string(),
            openai: "http://127.0.0.1:9".to_string(),
            google: "http://127.0.0.1:9".to_string(),
        },
        mcp_resource: None,
        default_capabilities: sync_api::capabilities::Capabilities::unlimited(),
        capabilities_client_id: None,
        account_upgrade_url: None,
        account_manage_url: None,
        openai_apps_challenge: None,
        logto_admin: None,
    }
}

/// A `Verifier` pointed at `mock`, configured with [`AUDIENCE`].
pub fn verifier_for(mock: &MockIssuer, fetch_base: Option<&str>) -> Verifier {
    Verifier::new(
        mock.base_url().to_string(),
        AUDIENCE.to_string(),
        fetch_base.map(str::to_string),
        reqwest::Client::new(),
    )
}

/// A syntactically valid token carrying `kid` — enough to reach `ensure_key`
/// without a real signature, for tests where the fetch fails or the kid is
/// never found before any signature would be checked.
pub fn token_with_kid(kid: &str) -> String {
    format!(
        "{}.{}.unchecked-signature",
        b64_json(&format!(r#"{{"alg":"ES384","kid":"{kid}"}}"#)),
        b64_json(r#"{"sub":"user-1"}"#),
    )
}

/// Base64url-(no-pad)-encodes a JSON string — the raw building block behind
/// [`token_with_kid`], exposed for tests that need to hand-craft a header or
/// claims segment `token_with_kid` doesn't cover (a bad `alg`, a mismatched
/// header, forged claims).
pub fn b64_json(json: &str) -> String {
    URL_SAFE_NO_PAD.encode(json.as_bytes())
}

/// Binds a listener, then immediately drops it — the port is free, but
/// nothing is listening, so a connection to it is refused right away.
pub async fn closed_port_origin() -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("binding a throwaway listener");
    let addr = listener
        .local_addr()
        .expect("the throwaway listener's address");
    drop(listener);
    format!("http://{addr}")
}

/// A `sub`-unique user id: table rows these tests insert are never cleaned
/// up (they run against the shared compose Postgres, not a throwaway
/// `#[sqlx::test]` database), so reusing a fixed id like `"user-1"` across
/// runs would make a row-count assertion depend on what a previous run left
/// behind.
pub fn unique_user_id(label: &str) -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("the system clock is after the Unix epoch")
        .as_nanos();
    format!("test-{label}-{nanos}-{n}")
}

/// A pool on `DATABASE_URL` with the service's migrations applied, for tests
/// that talk to the tables directly without starting the app (which is what
/// otherwise migrates). Without this such a test only passes on a database
/// some earlier test binary happened to migrate.
pub async fn migrated_pool() -> PgPool {
    let pool = PgPool::connect(&database_url())
        .await
        .expect("connecting the test pool");
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("running the service's migrations");
    pool
}

/// Inserts one minimal `workspaces` row for `user_id`, on its own connection
/// (the app's own pool is private to `AppState`). Exercises the same
/// `user_id` column `/sync/status` filters on.
pub async fn insert_workspace(user_id: &str) {
    let pool = PgPool::connect(&database_url())
        .await
        .expect("connecting a throwaway pool for test setup");

    sqlx::query(
        "INSERT INTO workspaces (id, name, color, created_at, updated_at, user_id) \
         VALUES ($1, 'Test workspace', '#000000', $2, $2, $3)",
    )
    .bind(format!("{user_id}-workspace"))
    .bind("2024-01-01T00:00:00.000Z")
    .bind(user_id)
    .execute(&pool)
    .await
    .expect("inserting the test workspace row");
}

/// `GET /sync/status` against the running test app, parsed as JSON.
pub async fn fetch_status(
    client: &reqwest::Client,
    addr: SocketAddr,
    token: &str,
) -> serde_json::Value {
    client
        .get(format!("http://{addr}/sync/status"))
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"))
        .send()
        .await
        .expect("the test app responds")
        .json()
        .await
        .expect("the body is JSON")
}

/// Stores `value` as `user_id`'s capabilities, straight into the table.
pub async fn set_capabilities(pool: &PgPool, user_id: &str, value: serde_json::Value) {
    sqlx::query(
        "INSERT INTO account_capabilities (user_id, capabilities) VALUES ($1, $2) \
         ON CONFLICT (user_id) DO UPDATE SET capabilities = EXCLUDED.capabilities",
    )
    .bind(user_id)
    .bind(value)
    .execute(pool)
    .await
    .expect("storing the test account's capabilities");
}

/// One workspace, one client, one project, any number of tasks.
pub fn free() -> serde_json::Value {
    serde_json::json!({
        "version": 1, "label": "Free",
        "limits": {"workspaces": 1, "clients": 1, "projects": 1, "tasks": null},
        "features": []
    })
}

/// Free's limits with the `api` feature: for tests about limits that go
/// through the MCP or REST, which need the feature to be called at all.
pub fn free_with_api() -> serde_json::Value {
    let mut value = free();
    value["features"] = serde_json::json!(["api"]);
    value
}

/// Runs `work` while `user_id`'s account lock (the per-account advisory lock
/// a limited account's writes take) is held on a connection of its own. The
/// lock is released once `work` is seen waiting for it. Returns whether
/// `work` waited, and its output.
pub async fn run_under_account_lock<T>(
    pool: &PgPool,
    user_id: &str,
    work: impl std::future::Future<Output = T>,
) -> (bool, T) {
    enum Race<T> {
        Finished(T),
        Waiting,
    }
    let mut conn = pool.acquire().await.expect("a connection for the lock");
    sqlx::query("SELECT pg_advisory_lock(hashtextextended($1, 0))")
        .bind(user_id)
        .execute(&mut *conn)
        .await
        .expect("taking the account lock");
    tokio::pin!(work);
    let race = tokio::time::timeout(std::time::Duration::from_secs(30), async {
        tokio::select! {
            output = &mut work => Race::Finished(output),
            () = wait_for_a_waiter(&mut conn) => Race::Waiting,
        }
    })
    .await
    .expect("the work neither finished nor waited for the lock");
    sqlx::query("SELECT pg_advisory_unlock(hashtextextended($1, 0))")
        .bind(user_id)
        .execute(&mut *conn)
        .await
        .expect("releasing the account lock");
    match race {
        Race::Finished(output) => (false, output),
        Race::Waiting => (true, work.await),
    }
}

/// Returns once another backend waits for a lock `conn` holds.
pub async fn wait_for_a_waiter(conn: &mut sqlx::PgConnection) {
    loop {
        let waiting: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity \
             WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid)))",
        )
        .fetch_one(&mut *conn)
        .await
        .expect("looking for a backend waiting on the lock");
        if waiting {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
}
