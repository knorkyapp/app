//! `GET /health`: liveness, and the server's clock as `serverTime` (Unix
//! milliseconds) for the apps to measure their own clock against.

mod common;

use common::{spawn_app, test_config, MockIssuer, AUDIENCE};

#[tokio::test]
async fn health_reports_ok_and_the_server_time_in_unix_milliseconds() {
    let mock = MockIssuer::start().await;
    let (addr, _server) = spawn_app(test_config(mock.base_url(), AUDIENCE, None)).await;

    let before = chrono::Utc::now().timestamp_millis();
    let response = reqwest::get(format!("http://{addr}/health"))
        .await
        .expect("the test app responds");
    let after = chrono::Utc::now().timestamp_millis();

    assert_eq!(response.status(), reqwest::StatusCode::OK);
    let body: serde_json::Value = response.json().await.expect("a JSON body");
    assert_eq!(body["status"], "ok");
    let server_time = body["serverTime"]
        .as_i64()
        .expect("serverTime is an integer");
    assert!(
        (before..=after).contains(&server_time),
        "serverTime {server_time} is not between {before} and {after}"
    );
}
