//! `POST /sync/upload`'s request-level answers, before any op is applied:
//! `401` without a token, `426` for another protocol version, `400` without
//! the protocol, device or client header or with a body that is not a batch,
//! and `413` above 500 ops (500 itself is fine).

mod common;

use common::unique_user_id;
use common::upload::{delete, new_id, Harness, PROTOCOL};
use reqwest::StatusCode;
use serde_json::{json, Value};

/// A request with a valid token and exactly the headers in `headers`.
fn request(h: &Harness, token: &str, headers: &[(&str, &str)]) -> reqwest::RequestBuilder {
    let mut builder = h
        .client
        .post(h.url())
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"));
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    builder
}

const ALL_HEADERS: [(&str, &str); 3] = [
    ("X-Sync-Protocol", PROTOCOL),
    ("X-Sync-Device", "device-1"),
    ("X-Sync-Client", "client-1"),
];

fn empty_batch() -> Value {
    json!({ "ops": [] })
}

#[tokio::test]
async fn no_token_is_401() {
    let h = Harness::start().await;

    let response = h
        .client
        .post(h.url())
        .header("X-Sync-Protocol", PROTOCOL)
        .header("X-Sync-Device", "device-1")
        .header("X-Sync-Client", "client-1")
        .json(&empty_batch())
        .send()
        .await
        .expect("the test app responds");

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

/// Any version but the current one: an older app, or one newer than this
/// server.
#[tokio::test]
async fn another_protocol_version_is_426() {
    for version in ["2", "4"] {
        assert_ne!(version, PROTOCOL);
        assert_eq!(
            status_for(version).await,
            StatusCode::UPGRADE_REQUIRED,
            "{version}"
        );
    }
}

async fn status_for(version: &str) -> StatusCode {
    let h = Harness::start().await;
    let token = h
        .mock
        .token(&unique_user_id("proto"), common::AUDIENCE, 300);

    let response = request(
        &h,
        &token,
        &[
            ("X-Sync-Protocol", version),
            ("X-Sync-Device", "device-1"),
            ("X-Sync-Client", "client-1"),
        ],
    )
    .json(&empty_batch())
    .send()
    .await
    .expect("the test app responds");

    response.status()
}

#[tokio::test]
async fn a_missing_protocol_header_is_400() {
    let h = Harness::start().await;
    let token = h
        .mock
        .token(&unique_user_id("proto"), common::AUDIENCE, 300);

    let response = request(&h, &token, &ALL_HEADERS[1..])
        .json(&empty_batch())
        .send()
        .await
        .expect("the test app responds");

    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_missing_device_or_client_header_is_400() {
    let h = Harness::start().await;
    let token = h
        .mock
        .token(&unique_user_id("proto"), common::AUDIENCE, 300);

    for missing in ["X-Sync-Device", "X-Sync-Client"] {
        let headers: Vec<(&str, &str)> = ALL_HEADERS
            .iter()
            .filter(|(name, _)| *name != missing)
            .copied()
            .collect();
        let response = request(&h, &token, &headers)
            .json(&empty_batch())
            .send()
            .await
            .expect("the test app responds");

        assert_eq!(
            response.status(),
            StatusCode::BAD_REQUEST,
            "without {missing}"
        );
    }
}

#[tokio::test]
async fn a_body_that_is_not_a_batch_is_400() {
    let h = Harness::start().await;
    let token = h
        .mock
        .token(&unique_user_id("proto"), common::AUDIENCE, 300);

    for body in ["not json", r#"{"ops": 5}"#, r#"{"nothing": []}"#] {
        let response = request(&h, &token, &ALL_HEADERS)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body)
            .send()
            .await
            .expect("the test app responds");

        assert_eq!(response.status(), StatusCode::BAD_REQUEST, "body {body}");
    }
}

#[tokio::test]
async fn an_empty_batch_answers_no_results() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("empty"), "desktop");

    let (status, body) = h.upload(&device, json!([])).await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, json!({ "results": [] }));
}

#[tokio::test]
async fn five_hundred_and_one_ops_is_413_and_nothing_is_applied() {
    let h = Harness::start().await;
    let user = unique_user_id("too-many");
    let device = h.device(&user, "desktop");
    let ops: Vec<Value> = (1..=501)
        .map(|n| delete(n, "task_tags", &new_id("tt")))
        .collect();

    let (status, _) = h.upload(&device, json!(ops)).await;

    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(h.log_count(&user).await, 0);
}

#[tokio::test]
async fn five_hundred_ops_are_accepted() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("five-hundred"), "desktop");
    // Ops without an `opId` are rejected before touching the database, which
    // keeps this boundary check fast; the count is what is under test.
    let ops: Vec<Value> = (1..=500)
        .map(|_| json!({ "op": "DELETE", "table": "task_tags", "id": new_id("tt"), "data": null }))
        .collect();

    let (status, body) = h.upload(&device, json!(ops)).await;

    assert_eq!(status, StatusCode::OK);
    let results = body["results"].as_array().expect("a results array");
    assert_eq!(results.len(), 500);
    assert!(results
        .iter()
        .all(|r| r["status"] == "rejected" && r["code"] == 400));
}
