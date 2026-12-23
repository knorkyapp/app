//! Agent work is the owner's history: deleting the task it names keeps the
//! rows, on the task's project, and a row naming a task that does not exist is refused like any
//! other foreign key.

mod common;

use common::unique_user_id;
use common::upload::{applied, delete, new_id, put, Harness};
use serde_json::{json, Value};

const AT: &str = "2026-10-30T12:00:00.000Z";

fn agent_work_put(op_id: i64, id: &str, task: &str) -> Value {
    put(
        op_id,
        "agent_work",
        id,
        json!({
            "agent": "claude-code", "session_id": "s1", "day": "2026-10-30",
            "task_id": task, "project_id": null, "model": "", "started_at": AT,
            "last_at": AT, "work_ms": 1000, "turns": 1, "input_tokens": 10,
            "output_tokens": 20, "cache_read_tokens": 0, "cache_write_tokens": 0,
            "created_at": AT, "updated_at": AT, "deleted_at": null
        }),
    )
}

#[tokio::test]
async fn a_row_naming_a_missing_task_is_refused() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("aw-parent"), "desktop");
    h.seed_fixture_parents(&device).await;
    let results = h
        .upload_ok(
            &device,
            json!([agent_work_put(1, &new_id("aw"), &new_id("never-uploaded"))]),
        )
        .await;
    assert_eq!(
        results,
        vec![json!({ "status": "rejected", "code": 409, "reason": "its parent is missing" })]
    );
}

#[tokio::test]
async fn deleting_a_task_for_good_keeps_its_agent_work() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("aw-keep"), "desktop");
    h.seed_fixture_parents(&device).await;
    let id = new_id("aw");
    let id = id.as_str();
    let results = h
        .upload_ok(&device, json!([agent_work_put(1, id, &device.task)]))
        .await;
    assert_eq!(results, vec![applied()]);

    let results = h
        .upload_ok(&device, json!([delete(2, "tasks", &device.task)]))
        .await;
    assert_eq!(results, vec![applied()]);

    assert!(h.row("tasks", &device.task).await.is_none());
    let row = h.row("agent_work", id).await.expect("the history stays");
    assert_eq!(row["deleted_at"], Value::Null);
    assert_eq!(row["work_ms"], 1000);
    // a row naming a task that is gone would stop every device's sync
    assert_eq!(row["task_id"], Value::Null);
    assert_eq!(row["project_id"], json!(device.project));
}

#[tokio::test]
async fn a_delete_that_would_leave_a_dangling_row_is_refused() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("aw-dangling"), "desktop");
    h.seed_fixture_parents(&device).await;

    // the task still belongs to the project: no device could store it alone
    let results = h
        .upload_ok(&device, json!([delete(1, "projects", &device.project)]))
        .await;

    assert_eq!(
        results,
        vec![
            json!({ "status": "rejected", "code": 409, "reason": "other rows still belong to it" })
        ]
    );
    assert!(h.row("projects", &device.project).await.is_some());
    assert!(h.row("tasks", &device.task).await.is_some());
}
