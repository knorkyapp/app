//! `GET /account`: the signed-in user's capabilities and the two account
//! links. The app reads this answer exactly, so the shape is asserted whole.

mod common;

use std::net::SocketAddr;

use common::{migrated_pool, spawn_app, test_config, unique_user_id, MockIssuer, AUDIENCE};
use serde_json::{json, Value};
use sync_api::capabilities::{store, Capabilities};
use sync_api::Config;

fn capabilities(label: &str, workspaces: u32) -> Capabilities {
    Capabilities::parse(&json!({
        "version": 1,
        "label": label,
        "limits": {"workspaces": workspaces, "clients": null, "projects": null, "tasks": null},
        "features": [],
    }))
    .expect("the test capabilities parse")
}

async fn app(config: Config) -> SocketAddr {
    spawn_app(config).await.0
}

async fn get_account(addr: SocketAddr, bearer: Option<&str>) -> reqwest::Response {
    let mut request = reqwest::Client::new().get(format!("http://{addr}/account"));
    if let Some(bearer) = bearer {
        request = request.bearer_auth(bearer);
    }
    request.send().await.expect("the test app responds")
}

#[tokio::test]
async fn without_a_token_it_is_401() {
    let mock = MockIssuer::start().await;
    let addr = app(test_config(mock.base_url(), AUDIENCE, None)).await;

    let response = get_account(addr, None).await;

    assert_eq!(response.status(), reqwest::StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_self_hosted_server_says_unlimited_and_sends_no_links() {
    let mock = MockIssuer::start().await;
    let addr = app(test_config(mock.base_url(), AUDIENCE, None)).await;
    let user = unique_user_id("account-self-hosted");
    let bearer = mock.token(&user, AUDIENCE, 300);

    let response = get_account(addr, Some(&bearer)).await;

    assert_eq!(response.status(), reqwest::StatusCode::OK);
    let body: Value = response.json().await.expect("the body is JSON");
    assert_eq!(
        body,
        json!({
            "capabilities": serde_json::to_value(Capabilities::unlimited()).unwrap(),
            "canDeleteAccount": false,
        })
    );
    assert!(body.get("upgradeUrl").is_none(), "{body}");
    assert!(body.get("manageUrl").is_none(), "{body}");
}

#[tokio::test]
async fn the_hosted_default_and_links() {
    let mock = MockIssuer::start().await;
    let free = capabilities("Free", 1);
    let mut config = test_config(mock.base_url(), AUDIENCE, None);
    config.default_capabilities = free.clone();
    config.account_upgrade_url = Some("https://example.test/upgrade?x=1".to_string());
    config.account_manage_url = Some("https://example.test/manage".to_string());
    let addr = app(config).await;
    let user = unique_user_id("account-hosted");
    let bearer = mock.token(&user, AUDIENCE, 300);

    let response = get_account(addr, Some(&bearer)).await;

    assert_eq!(response.status(), reqwest::StatusCode::OK);
    let body: Value = response.json().await.expect("the body is JSON");
    assert_eq!(
        body,
        json!({
            "capabilities": serde_json::to_value(&free).unwrap(),
            "upgradeUrl": "https://example.test/upgrade?x=1",
            "manageUrl": "https://example.test/manage",
            "canDeleteAccount": false,
        })
    );
}

#[tokio::test]
async fn only_the_configured_link_is_sent() {
    let mock = MockIssuer::start().await;
    let mut config = test_config(mock.base_url(), AUDIENCE, None);
    config.account_manage_url = Some("https://example.test/manage".to_string());
    let addr = app(config).await;
    let user = unique_user_id("account-one-link");
    let bearer = mock.token(&user, AUDIENCE, 300);

    let body: Value = get_account(addr, Some(&bearer))
        .await
        .json()
        .await
        .expect("the body is JSON");

    assert_eq!(body["manageUrl"], json!("https://example.test/manage"));
    assert!(body.get("upgradeUrl").is_none(), "{body}");
}

#[tokio::test]
async fn a_stored_value_wins() {
    let mock = MockIssuer::start().await;
    let mut config = test_config(mock.base_url(), AUDIENCE, None);
    config.default_capabilities = capabilities("Free", 1);
    let addr = app(config).await;
    let user = unique_user_id("account-stored");
    let other = unique_user_id("account-other");
    let larger = capabilities("Larger", 50);
    store::save(&migrated_pool().await, &user, &larger)
        .await
        .expect("storing the capabilities");

    let mine: Value = get_account(addr, Some(&mock.token(&user, AUDIENCE, 300)))
        .await
        .json()
        .await
        .expect("the body is JSON");
    let theirs: Value = get_account(addr, Some(&mock.token(&other, AUDIENCE, 300)))
        .await
        .json()
        .await
        .expect("the body is JSON");

    assert_eq!(mine["capabilities"], serde_json::to_value(&larger).unwrap());
    assert_eq!(
        theirs["capabilities"],
        serde_json::to_value(capabilities("Free", 1)).unwrap(),
        "another account keeps the default"
    );
}
