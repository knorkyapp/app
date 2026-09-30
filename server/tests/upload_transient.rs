//! The transient-error path, end to end: a database error that says nothing
//! about the op itself — a lock the service could not get in time — must
//! fail the whole request with `500` so the client retries the batch (see
//! `apply::failure`), never invent a `rejected` result for it. Every other
//! upload test's ops always succeed or fail on their own terms; nothing else
//! in the suite ever contends for a row's lock, so nothing else would catch
//! `apply::failure::rejection_code` mapping every database error, a lock
//! timeout included, to a permanent rejection.

mod common;

use common::upload::{new_id, patch, task_put, Harness};
use common::{database_url, unique_user_id};
use serde_json::json;
use sqlx::Connection;

#[tokio::test]
async fn a_row_locked_by_another_transaction_fails_the_whole_request_not_just_that_op() {
    // A short `lock_timeout` on every connection this test's app opens: long
    // enough that the seeding PUT below (nothing else is contending yet)
    // always succeeds, short enough that the test doesn't hang once the row
    // is genuinely locked.
    let app_url = format!("{}?options=-c%20lock_timeout%3D200", database_url());
    let h = Harness::start_with_database_url(app_url).await;
    let device = h.device(&unique_user_id("transient"), "desktop");
    let task = new_id("task");
    h.upload_ok(&device, json!([task_put(&device, 1, &task, "Original")]))
        .await;

    // A separate connection — on the plain `DATABASE_URL`, no lock_timeout —
    // takes and holds the row's lock inside an open transaction, exactly as
    // a concurrent write from another request would while it runs.
    let mut locker = sqlx::PgConnection::connect(&database_url())
        .await
        .expect("connecting the locking connection");
    let mut locking_tx = locker
        .begin()
        .await
        .expect("starting the locking transaction");
    sqlx::query("SELECT 1 FROM tasks WHERE id = $1 FOR UPDATE")
        .bind(&task)
        .fetch_one(&mut *locking_tx)
        .await
        .expect("taking the row lock");

    let (status, body) = h
        .upload(
            &device,
            json!([patch(2, "tasks", &task, json!({ "title": "Changed" }))]),
        )
        .await;

    assert_eq!(status, reqwest::StatusCode::INTERNAL_SERVER_ERROR, "{body}");
    assert_eq!(
        h.row("tasks", &task).await.unwrap()["title"],
        "Original",
        "a request that failed as a whole must not have changed the row"
    );
    assert_eq!(
        h.log("tasks", &task).await.len(),
        1,
        "only the seeding PUT is logged; the op that hit the lock timeout logs nothing"
    );

    // Release the lock and try again: the same op now applies cleanly.
    locking_tx.rollback().await.expect("releasing the row lock");

    let results = h
        .upload_ok(
            &device,
            json!([patch(2, "tasks", &task, json!({ "title": "Changed" }))]),
        )
        .await;

    assert_eq!(results[0]["status"], "applied");
    assert_eq!(h.row("tasks", &task).await.unwrap()["title"], "Changed");
}
