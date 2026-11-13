//! `GET /sync/status`: the `AuthUser` extractor guards it end-to-end (a
//! missing token is `401`, an unreachable issuer is `503`, a valid token
//! (any bearer-scheme case) succeeds), and its body reports the caller's own
//! row count across the synced tables -- `false`/`0` for a fresh user,
//! `true`/`1` after one row lands for them, and still `false`/`0` for a
//! different user. It also names the upload protocols the server takes.

mod common;

use common::{
    closed_port_origin, fetch_status, insert_workspace, spawn_app, test_config, token_with_kid,
    unique_user_id, MockIssuer, AUDIENCE,
};
use serde_json::json;

#[tokio::test]
async fn an_unreachable_issuer_answers_503_with_retry_after_not_401() {
    let mock = MockIssuer::start().await; // only for a well-formed issuer string
    let closed = closed_port_origin().await;
    let config = test_config(mock.base_url(), AUDIENCE, Some(&closed));
    let (addr, _server) = spawn_app(config).await;

    let response = reqwest::Client::new()
        .get(format!("http://{addr}/sync/status"))
        .header(
            reqwest::header::AUTHORIZATION,
            format!("Bearer {}", token_with_kid("whatever")),
        )
        .send()
        .await
        .expect("the test app responds");

    assert_eq!(response.status(), reqwest::StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(
        response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok()),
        Some("30")
    );
}

#[tokio::test]
async fn sync_status_without_a_token_is_rejected_with_www_authenticate_and_a_json_error_body() {
    let mock = MockIssuer::start().await;
    let config = test_config(mock.base_url(), AUDIENCE, None);
    let (addr, _server) = spawn_app(config).await;

    let response = reqwest::Client::new()
        .get(format!("http://{addr}/sync/status"))
        .send()
        .await
        .expect("the test app responds");

    assert_eq!(response.status(), reqwest::StatusCode::UNAUTHORIZED);
    assert_eq!(
        response
            .headers()
            .get(reqwest::header::WWW_AUTHENTICATE)
            .and_then(|value| value.to_str().ok()),
        Some("Bearer")
    );

    let body: serde_json::Value = response.json().await.expect("the body is JSON");
    assert!(
        body.get("error").is_some(),
        "expected a JSON body with an \"error\" field, got: {body}"
    );
}

#[tokio::test]
async fn a_valid_token_through_sync_status_succeeds() {
    let mock = MockIssuer::start().await;
    let config = test_config(mock.base_url(), AUDIENCE, None);
    let (addr, _server) = spawn_app(config).await;
    let token = mock.token("user-1", AUDIENCE, 300);

    let response = reqwest::Client::new()
        .get(format!("http://{addr}/sync/status"))
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"))
        .send()
        .await
        .expect("the test app responds");

    assert_eq!(response.status(), reqwest::StatusCode::OK);
}

#[tokio::test]
async fn a_lowercase_bearer_scheme_is_accepted() {
    let mock = MockIssuer::start().await;
    let config = test_config(mock.base_url(), AUDIENCE, None);
    let (addr, _server) = spawn_app(config).await;
    let token = mock.token("user-1", AUDIENCE, 300);

    let response = reqwest::Client::new()
        .get(format!("http://{addr}/sync/status"))
        .header(reqwest::header::AUTHORIZATION, format!("bearer {token}"))
        .send()
        .await
        .expect("the test app responds");

    assert_eq!(response.status(), reqwest::StatusCode::OK);
}

#[tokio::test]
async fn sync_status_reports_hasdata_and_row_count_scoped_to_the_caller() {
    let mock = MockIssuer::start().await;
    let config = test_config(mock.base_url(), AUDIENCE, None);
    let (addr, _server) = spawn_app(config).await;
    let client = reqwest::Client::new();

    let owner = unique_user_id("status-owner");
    let other = unique_user_id("status-other");
    let owner_token = mock.token(&owner, AUDIENCE, 300);
    let other_token = mock.token(&other, AUDIENCE, 300);

    let before = fetch_status(&client, addr, &owner_token).await;
    assert_eq!(
        before,
        json!({ "hasData": false, "rows": 0, "minProtocol": 13, "protocol": 14 })
    );

    insert_workspace(&owner).await;

    let after = fetch_status(&client, addr, &owner_token).await;
    assert_eq!(
        after,
        json!({ "hasData": true, "rows": 1, "minProtocol": 13, "protocol": 14 })
    );

    let other_status = fetch_status(&client, addr, &other_token).await;
    assert_eq!(
        other_status,
        json!({ "hasData": false, "rows": 0, "minProtocol": 13, "protocol": 14 }),
        "another user's row must not be counted for this caller"
    );
}
