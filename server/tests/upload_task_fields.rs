//! Task fields and their values sync like every other row: a value needs its
//! task and its field, and one cleared and set again (its row deleted, then
//! written with the same derived id) arrives on the server again.

mod common;

use common::unique_user_id;
use common::upload::{applied, delete, new_id, put, statuses, Harness};
use serde_json::{json, Value};

const AT: &str = "2026-10-28T12:00:00.000Z";

fn field_put(op_id: i64, id: &str, workspace: &str) -> Value {
    put(
        op_id,
        "task_fields",
        id,
        json!({
            "workspace_id": workspace, "label": "Ticket", "type": "text", "config": "{}",
            "sort_order": 0, "created_at": AT, "updated_at": AT, "deleted_at": null
        }),
    )
}

fn value_put(op_id: i64, task: &str, field: &str, value: &str) -> Value {
    put(
        op_id,
        "task_field_values",
        &format!("{task}:{field}"),
        json!({
            "task_id": task, "field_id": field, "value": value,
            "created_at": AT, "updated_at": AT, "deleted_at": null
        }),
    )
}

#[tokio::test]
async fn a_field_and_its_value_are_applied_and_a_value_without_its_task_is_refused() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("fields"), "desktop");
    h.seed_fixture_parents(&device).await;
    let field = new_id("field");
    let stray = new_id("never-uploaded");

    let results = h
        .upload_ok(
            &device,
            json!([
                field_put(1, &field, &device.workspace),
                value_put(2, &device.task, &field, "\"ABC-1\""),
                value_put(3, &stray, &field, "\"x\""),
            ]),
        )
        .await;

    assert_eq!(
        results,
        vec![
            applied(),
            applied(),
            json!({ "status": "rejected", "code": 409, "reason": "its parent is missing" })
        ]
    );
    let row = h
        .row("task_field_values", &format!("{}:{field}", device.task))
        .await
        .expect("the value is stored");
    assert_eq!(row["value"], "\"ABC-1\"");
}

#[tokio::test]
async fn a_value_cleared_and_set_again_is_stored_again() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("fields-again"), "desktop");
    h.seed_fixture_parents(&device).await;
    let field = new_id("field");
    let id = format!("{}:{field}", device.task);

    let results = h
        .upload_ok(
            &device,
            json!([
                field_put(1, &field, &device.workspace),
                value_put(2, &device.task, &field, "\"A\""),
                delete(3, "task_field_values", &id),
                value_put(4, &device.task, &field, "\"B\""),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["applied"; 4]);
    let row = h.row("task_field_values", &id).await.expect("set again");
    assert_eq!(row["value"], "\"B\"");
    assert_eq!(row["deleted_at"], Value::Null);
}
