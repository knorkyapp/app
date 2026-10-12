//! `DELETE /sync/data`: deletes every synced row of the caller's and their
//! change log, only with the confirmation in the body, and never anything of
//! another user's.

mod common;

use common::unique_user_id;
use common::upload::{task_put, Device, Harness};
use serde_json::{json, Value};
use sync_api::routes::account_data::CONFIRM;

async fn delete_data(h: &Harness, device: &Device, body: Value) -> (reqwest::StatusCode, Value) {
    let response = h
        .client
        .delete(format!("http://{}/sync/data", h.addr))
        .header(
            reqwest::header::AUTHORIZATION,
            format!("Bearer {}", device.token),
        )
        .json(&body)
        .send()
        .await
        .expect("the test app responds");
    let status = response.status();
    (status, response.json().await.unwrap_or(Value::Null))
}

async fn rows_of(h: &Harness, user_id: &str) -> i64 {
    let mut total = 0;
    for table in sync_api::schema::SYNCED_TABLES {
        let count: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT COUNT(*) FROM {table} WHERE user_id = $1"
        )))
        .bind(user_id)
        .fetch_one(&h.pool)
        .await
        .expect("counting rows");
        total += count;
    }
    total
}

/// A user with the fixture parents and one task uploaded through the API, so
/// the change log holds a row of theirs too.
async fn user_with_data(h: &Harness, label: &str) -> Device {
    let device = h.device(&unique_user_id(label), "desktop");
    h.upload_ok(
        &device,
        json!([task_put(
            &device,
            1,
            &format!("{}-t", device.user_id),
            "Build"
        )]),
    )
    .await;
    assert!(rows_of(h, &device.user_id).await > 0);
    assert!(h.log_count(&device.user_id).await > 0);
    device
}

#[tokio::test]
async fn deletes_every_row_and_the_change_log_of_the_caller_only() {
    let h = Harness::start().await;
    let owner = user_with_data(&h, "wipe-owner").await;
    let other = user_with_data(&h, "wipe-other").await;
    let other_rows = rows_of(&h, &other.user_id).await;

    let (status, body) = delete_data(&h, &owner, json!({ "confirm": CONFIRM })).await;

    assert_eq!(status, reqwest::StatusCode::OK, "{body}");
    assert_eq!(body["deleted"], json!(5)); // workspace, project, two tasks, tag
    assert_eq!(rows_of(&h, &owner.user_id).await, 0);
    assert_eq!(h.log_count(&owner.user_id).await, 0);
    assert_eq!(
        rows_of(&h, &other.user_id).await,
        other_rows,
        "another user's data stays"
    );
    assert!(h.log_count(&other.user_id).await > 0);
}

#[tokio::test]
async fn refuses_without_the_confirmation_and_deletes_nothing() {
    let h = Harness::start().await;
    let owner = user_with_data(&h, "wipe-unconfirmed").await;
    let before = rows_of(&h, &owner.user_id).await;

    for body in [
        json!({}),
        json!({ "confirm": "yes" }),
        json!({ "confirm": true }),
    ] {
        let (status, answer) = delete_data(&h, &owner, body.clone()).await;
        assert_eq!(
            status,
            reqwest::StatusCode::BAD_REQUEST,
            "{body} → {answer}"
        );
        assert!(answer.get("error").is_some());
    }
    assert_eq!(rows_of(&h, &owner.user_id).await, before);
}

#[tokio::test]
async fn refuses_without_a_token() {
    let h = Harness::start().await;
    let response = h
        .client
        .delete(format!("http://{}/sync/data", h.addr))
        .json(&json!({ "confirm": CONFIRM }))
        .send()
        .await
        .expect("the test app responds");
    assert_eq!(response.status(), reqwest::StatusCode::UNAUTHORIZED);
}
