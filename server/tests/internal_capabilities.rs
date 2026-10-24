//! `PUT /internal/accounts/{sub}/capabilities`: only the configured machine
//! client, with the right scope, may set an account's capabilities.

mod common;

use std::net::SocketAddr;
use std::time::{SystemTime, UNIX_EPOCH};

use common::{migrated_pool, spawn_app, test_config, unique_user_id, MockIssuer, AUDIENCE};
use serde_json::{json, Value};
use sync_api::capabilities::{store, Capabilities};

const MACHINE: &str = "capabilities-writer";

fn free_json() -> Value {
    json!({
        "version": 1,
        "label": "Free",
        "limits": {"workspaces": 1, "clients": 1, "projects": 1, "tasks": null},
        "features": [],
    })
}

/// A token for `sub` carrying `scope` (omitted when `None`).
fn token(mock: &MockIssuer, sub: &str, scope: Option<&str>) -> String {
    token_claiming(mock, sub, scope.map(|scope| json!(scope)))
}

/// A token for `sub` whose `scope` claim is any JSON value.
fn token_claiming(mock: &MockIssuer, sub: &str, scope: Option<Value>) -> String {
    let exp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("the system clock is after the Unix epoch")
        .as_secs()
        + 600;
    let mut claims = json!({
        "sub": sub,
        "aud": AUDIENCE,
        "iss": mock.base_url(),
        "exp": exp,
    });
    if let Some(scope) = scope {
        claims["scope"] = scope;
    }
    mock.token_with_claims(&claims)
}

async fn app(mock: &MockIssuer, client_id: Option<&str>) -> SocketAddr {
    let mut config = test_config(mock.base_url(), AUDIENCE, None);
    config.capabilities_client_id = client_id.map(str::to_string);
    spawn_app(config).await.0
}

async fn put(addr: SocketAddr, sub: &str, bearer: Option<&str>, body: &Value) -> reqwest::Response {
    let mut request = reqwest::Client::new()
        .put(format!(
            "http://{addr}/internal/accounts/{sub}/capabilities"
        ))
        .json(body);
    if let Some(bearer) = bearer {
        request = request.bearer_auth(bearer);
    }
    request.send().await.expect("the test app responds")
}

#[tokio::test]
async fn the_route_does_not_exist_unless_configured() {
    let mock = MockIssuer::start().await;
    let addr = app(&mock, None).await;
    let bearer = token(&mock, MACHINE, Some("capabilities:write"));

    let response = put(addr, "someone", Some(&bearer), &free_json()).await;

    assert_eq!(response.status(), reqwest::StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn without_a_token_it_is_401() {
    let mock = MockIssuer::start().await;
    let addr = app(&mock, Some(MACHINE)).await;

    let response = put(addr, "someone", None, &free_json()).await;

    assert_eq!(response.status(), reqwest::StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_user_token_is_403() {
    let mock = MockIssuer::start().await;
    let addr = app(&mock, Some(MACHINE)).await;
    let user = unique_user_id("caps-user");
    let bearer = token(&mock, &user, Some("capabilities:write"));

    let response = put(addr, &user, Some(&bearer), &free_json()).await;

    assert_eq!(response.status(), reqwest::StatusCode::FORBIDDEN);
    let body: Value = response.json().await.unwrap();
    assert_eq!(body, json!({"error": "not allowed"}));
    let pool = migrated_pool().await;
    let mut conn = pool.acquire().await.unwrap();
    let stored = store::load(&mut conn, &user, &Capabilities::unlimited())
        .await
        .unwrap();
    assert_eq!(stored, Capabilities::unlimited(), "nothing was stored");
}

#[tokio::test]
async fn the_machine_without_the_scope_is_403() {
    let mock = MockIssuer::start().await;
    let addr = app(&mock, Some(MACHINE)).await;

    for scope in [Some("other"), None] {
        let bearer = token(&mock, MACHINE, scope);
        let response = put(addr, "someone", Some(&bearer), &free_json()).await;
        assert_eq!(
            response.status(),
            reqwest::StatusCode::FORBIDDEN,
            "{scope:?}"
        );
    }
}

#[tokio::test]
async fn the_scope_may_be_one_of_several() {
    let mock = MockIssuer::start().await;
    let addr = app(&mock, Some(MACHINE)).await;
    let user = unique_user_id("caps-scopes");
    let bearer = token(&mock, MACHINE, Some("other capabilities:write more"));

    let response = put(addr, &user, Some(&bearer), &free_json()).await;

    assert_eq!(response.status(), reqwest::StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn the_scope_may_be_a_list() {
    let mock = MockIssuer::start().await;
    let addr = app(&mock, Some(MACHINE)).await;
    let user = unique_user_id("caps-scope-list");
    let bearer = token_claiming(&mock, MACHINE, Some(json!(["capabilities:write"])));

    let response = put(addr, &user, Some(&bearer), &free_json()).await;

    assert_eq!(response.status(), reqwest::StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn a_bad_body_is_400_and_stores_nothing() {
    let mock = MockIssuer::start().await;
    let addr = app(&mock, Some(MACHINE)).await;
    let user = unique_user_id("caps-bad");
    let bearer = token(&mock, MACHINE, Some("capabilities:write"));

    let response = put(addr, &user, Some(&bearer), &json!({"version": 2})).await;

    assert_eq!(response.status(), reqwest::StatusCode::BAD_REQUEST);
    let body: Value = response.json().await.unwrap();
    assert!(body["error"].is_string(), "{body}");
    let pool = migrated_pool().await;
    let rows: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM account_capabilities WHERE user_id = $1")
            .bind(&user)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn a_sub_longer_than_255_characters_is_400() {
    let mock = MockIssuer::start().await;
    let addr = app(&mock, Some(MACHINE)).await;
    let bearer = token(&mock, MACHINE, Some("capabilities:write"));

    let response = put(addr, &"a".repeat(256), Some(&bearer), &free_json()).await;

    assert_eq!(response.status(), reqwest::StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn the_machine_sets_an_accounts_capabilities() {
    let mock = MockIssuer::start().await;
    let addr = app(&mock, Some(MACHINE)).await;
    let user = unique_user_id("caps-set");
    let bearer = token(&mock, MACHINE, Some("capabilities:write"));

    let response = put(addr, &user, Some(&bearer), &free_json()).await;

    assert_eq!(response.status(), reqwest::StatusCode::NO_CONTENT);
    let pool = migrated_pool().await;
    let mut conn = pool.acquire().await.unwrap();
    let stored = store::load(&mut conn, &user, &Capabilities::unlimited())
        .await
        .unwrap();
    assert_eq!(stored, Capabilities::parse(&free_json()).unwrap());
}
