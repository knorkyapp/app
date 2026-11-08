//! `POST /sync/upload` keeps time off to-do tasks and a task's type fixed
//! (`apply::task_types`): `409` with the reason the app shows. A stop or a
//! delete of an entry already on a to-do still goes through.

mod common;

use common::tree::{entry_put, task_put as tree_task_put, CREATED};
use common::unique_user_id;
use common::upload::{applied, delete, new_id, patch, Device, Harness};
use serde_json::{json, Value};

const HOLDS_NO_TIME: &str = "the task is a to-do and holds no time";
const TYPE_FIXED: &str = "a task's type cannot change";

fn refused(reason: &str) -> Value {
    json!({ "status": "rejected", "code": 409, "reason": reason })
}

/// A new task of `task_type` in the device's fixture project.
async fn task_of_type(h: &Harness, device: &Device, op_id: i64, task_type: &str) -> String {
    let id = new_id("task");
    let mut op = tree_task_put(op_id, &id, &device.project);
    op["data"]["task_type"] = json!(task_type);
    let results = h.upload_ok(device, json!([op])).await;
    assert_eq!(results, vec![applied()], "seeding a {task_type} task");
    id
}

async fn seed_running_entry(h: &Harness, device: &Device, task: &str) -> String {
    let entry = new_id("entry");
    sqlx::query(
        "INSERT INTO time_entries (id, task_id, start_time, created_at, updated_at, owner_device_id, heartbeat_at, user_id) \
         VALUES ($1, $2, '2026-10-01T07:00:00.000Z', '2026-10-01T07:00:00.000Z', '2026-10-01T07:00:00.000Z', $3, '2026-10-01T07:00:00.000Z', $4)",
    )
    .bind(&entry)
    .bind(task)
    .bind(&device.device_id)
    .bind(&device.user_id)
    .execute(&h.pool)
    .await
    .expect("seeding a running entry");
    entry
}

#[tokio::test]
async fn time_entry_on_todo_task_rejected() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("todo-entry"), "desktop");
    let task = task_of_type(&h, &device, 1, "todo").await;
    let entry = new_id("entry");

    let results = h
        .upload_ok(&device, json!([entry_put(2, &entry, &task)]))
        .await;

    assert_eq!(results, vec![refused(HOLDS_NO_TIME)]);
    assert!(h.row("time_entries", &entry).await.is_none());
}

#[tokio::test]
async fn time_entry_on_timed_task_applies() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("timed-entry"), "desktop");
    let task = task_of_type(&h, &device, 1, "timed").await;
    let entry = new_id("entry");

    let results = h
        .upload_ok(&device, json!([entry_put(2, &entry, &task)]))
        .await;

    assert_eq!(results, vec![applied()]);
    assert!(h.row("time_entries", &entry).await.is_some());
}

#[tokio::test]
async fn move_onto_todo_rejected() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("move-todo"), "desktop");
    let timed = task_of_type(&h, &device, 1, "timed").await;
    let todo = task_of_type(&h, &device, 2, "todo").await;
    let entry = new_id("entry");
    h.upload_ok(&device, json!([entry_put(3, &entry, &timed)]))
        .await;

    let results = h
        .upload_ok(
            &device,
            json!([patch(4, "time_entries", &entry, json!({ "task_id": todo }))]),
        )
        .await;

    assert_eq!(results, vec![refused(HOLDS_NO_TIME)]);
    assert_eq!(
        h.row("time_entries", &entry).await.unwrap()["task_id"],
        timed.as_str()
    );
}

#[tokio::test]
async fn stop_on_todo_entry_applies() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("stop-todo"), "desktop");
    let todo = task_of_type(&h, &device, 1, "todo").await;
    let entry = seed_running_entry(&h, &device, &todo).await;

    let results = h
        .upload_ok(
            &device,
            json!([patch(
                2,
                "time_entries",
                &entry,
                json!({ "end_time": CREATED, "duration_ms": 1000, "updated_at": CREATED })
            )]),
        )
        .await;

    assert_eq!(results, vec![applied()]);
    assert_eq!(
        h.row("time_entries", &entry).await.unwrap()["end_time"],
        CREATED
    );
}

#[tokio::test]
async fn delete_entry_on_todo_applies() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("delete-todo"), "desktop");
    let todo = task_of_type(&h, &device, 1, "todo").await;
    let entry = seed_running_entry(&h, &device, &todo).await;

    let results = h
        .upload_ok(&device, json!([delete(2, "time_entries", &entry)]))
        .await;

    assert_eq!(results, vec![applied()]);
    assert!(h.row("time_entries", &entry).await.is_none());
}

#[tokio::test]
async fn task_type_change_rejected() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("type-change"), "desktop");
    let task = task_of_type(&h, &device, 1, "timed").await;
    let mut put_again = tree_task_put(3, &task, &device.project);
    put_again["data"]["task_type"] = json!("todo");

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(2, "tasks", &task, json!({ "task_type": "todo" })),
                put_again,
                patch(4, "tasks", &task, json!({ "task_type": "timed" })),
            ]),
        )
        .await;

    assert_eq!(
        results,
        vec![refused(TYPE_FIXED), refused(TYPE_FIXED), applied()]
    );
    assert_eq!(h.row("tasks", &task).await.unwrap()["task_type"], "timed");
}

#[tokio::test]
async fn task_patch_without_type_applies() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("patch-no-type"), "desktop");
    let task = task_of_type(&h, &device, 1, "todo").await;

    let results = h
        .upload_ok(
            &device,
            json!([patch(2, "tasks", &task, json!({ "title": "Renamed" }))]),
        )
        .await;

    assert_eq!(results, vec![applied()]);
    let row = h.row("tasks", &task).await.unwrap();
    assert_eq!(row["title"], "Renamed");
    assert_eq!(row["task_type"], "todo");
}

#[tokio::test]
async fn unknown_type_holds_no_time() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("unknown-type"), "desktop");
    let task = task_of_type(&h, &device, 1, "later-kind").await;
    let entry = new_id("entry");

    let results = h
        .upload_ok(&device, json!([entry_put(2, &entry, &task)]))
        .await;

    assert_eq!(results, vec![refused(HOLDS_NO_TIME)]);
}
