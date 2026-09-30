//! `POST /sync/upload` against input Postgres cannot store: a NUL character
//! in a value, a row id, a table or a column name. Each must be rejected as
//! that op alone with the rest of the batch applied — never a `500`, which
//! the client would retry forever, wedging the device.

mod common;

use common::unique_user_id;
use common::upload::{new_id, patch, statuses, task_put, Harness};
use serde_json::{json, Value};

fn reason(result: &Value) -> &str {
    result["reason"].as_str().unwrap_or_default()
}

#[tokio::test]
async fn a_nul_in_a_value_rejects_that_op_alone_before_it_reaches_postgres() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("nul-value"), "desktop");
    let (task, other) = (new_id("task"), new_id("task"));
    h.upload_ok(&device, json!([task_put(&device, 1, &task, "Original")]))
        .await;

    let (status, body) = h
        .upload(
            &device,
            json!([
                task_put(&device, 2, &other, "Fine"),
                patch(3, "tasks", &task, json!({ "notes": "a\u{0000}b" })),
            ]),
        )
        .await;

    assert_eq!(status, reqwest::StatusCode::OK, "{body}");
    let results = body["results"].as_array().unwrap();
    assert_eq!(statuses(results), ["applied", "rejected"]);
    assert_eq!(results[1]["code"], 400);
    assert!(
        reason(&results[1]).contains("NUL"),
        "validation, not Postgres, refuses it: {}",
        results[1]
    );
    assert!(h.row("tasks", &other).await.is_some());
    assert_eq!(h.row("tasks", &task).await.unwrap()["notes"], "");

    let log = h.log("tasks", &task).await;
    assert_eq!(log.len(), 2);
    assert_eq!(log[1]["status"], "rejected");
    assert_eq!(
        log[1]["changed"],
        json!({}),
        "the unstorable data is dropped from the log row"
    );
}

#[tokio::test]
async fn a_nul_in_the_row_id_is_rejected_and_logged_under_a_sanitised_id() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("nul-id"), "desktop");
    let other = new_id("task");
    let base = new_id("task");
    let hostile_id = format!("{base}\u{0000}x");

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(1, "tasks", &hostile_id, json!({ "title": "x" })),
                task_put(&device, 2, &other, "Fine"),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["rejected", "applied"]);
    assert_eq!(results[0]["code"], 400);
    assert!(reason(&results[0]).contains("NUL"), "{}", results[0]);
    let log = h.log("tasks", &format!("{base}\u{FFFD}x")).await;
    assert_eq!(log.len(), 1, "logged with the NUL replaced");
    assert_eq!(log[0]["status"], "rejected");
}

#[tokio::test]
async fn a_nul_in_the_table_the_op_or_a_column_name_is_rejected_alone() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("nul-names"), "desktop");
    let (task, other) = (new_id("task"), new_id("task"));
    h.upload_ok(&device, json!([task_put(&device, 1, &task, "Original")]))
        .await;

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(2, "tas\u{0000}ks", &task, json!({ "title": "x" })),
                { "opId": 3, "op": "PAT\u{0000}CH", "table": "tasks", "id": task, "data": { "title": "x" } },
                patch(4, "tasks", &task, json!({ "no\u{0000}tes": "x" })),
                task_put(&device, 5, &other, "Fine"),
            ]),
        )
        .await;

    assert_eq!(
        statuses(&results),
        ["rejected", "rejected", "rejected", "applied"]
    );
    assert!(
        results[..3].iter().all(|r| r["code"] == 400),
        "{results:#?}"
    );
    assert_eq!(h.row("tasks", &task).await.unwrap()["title"], "Original");
}
