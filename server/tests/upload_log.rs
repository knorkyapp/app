//! What `sync_change_log` records for an upload: a heartbeat-only patch on a
//! running entry is applied but not logged (one running timer would
//! otherwise write thousands of rows a day), while any other edit to the
//! same entry — a note, the stop, a later duration correction — is.

mod common;

use common::unique_user_id;
use common::upload::{applied, delete, new_id, patch, put, running_entry_put, Harness};
use serde_json::{json, Value};

#[tokio::test]
async fn a_heartbeat_only_patch_on_a_running_entry_is_applied_and_not_logged() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("heartbeat"), "desktop");
    let entry = new_id("entry");
    h.upload_ok(
        &device,
        json!([running_entry_put(&device, 1, &entry, "d1")]),
    )
    .await;
    assert_eq!(h.log("time_entries", &entry).await.len(), 1);

    let beats = h
        .upload_ok(
            &device,
            json!([
                patch(
                    2,
                    "time_entries",
                    &entry,
                    json!({
                        "heartbeat_at": "2026-09-01T09:00:30.000Z",
                        "duration_ms": 30000,
                        "updated_at": "2026-09-01T09:00:30.000Z"
                    })
                ),
                patch(
                    3,
                    "time_entries",
                    &entry,
                    json!({
                        "heartbeat_at": "2026-09-01T09:01:00.000Z",
                        "duration_ms": 60000,
                        "owner_device_id": "d2",
                        "updated_at": "2026-09-01T09:01:00.000Z"
                    })
                ),
            ]),
        )
        .await;

    assert_eq!(beats, vec![applied(), applied()]);
    let row = h
        .row("time_entries", &entry)
        .await
        .expect("the entry exists");
    assert_eq!(row["duration_ms"], 60000);
    assert_eq!(row["heartbeat_at"], "2026-09-01T09:01:00.000Z");
    assert_eq!(row["owner_device_id"], "d2");
    assert_eq!(
        h.log("time_entries", &entry).await.len(),
        1,
        "heartbeats are not logged"
    );

    let note = h
        .upload_ok(
            &device,
            json!([patch(
                4,
                "time_entries",
                &entry,
                json!({ "note": "Standup", "updated_at": "2026-09-01T09:02:00.000Z" })
            )]),
        )
        .await;

    assert_eq!(note, vec![applied()]);
    let log = h.log("time_entries", &entry).await;
    assert_eq!(log.len(), 2, "a note edit on the same entry is logged");
    assert_eq!(log[1]["op_id"], 4);
    assert_eq!(
        log[1]["previous"],
        json!({ "note": "", "updated_at": "2026-09-01T09:01:00.000Z" })
    );
}

#[tokio::test]
async fn stopping_an_entry_and_correcting_a_stopped_entrys_duration_are_logged() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("stop"), "desktop");
    let entry = new_id("entry");
    h.upload_ok(
        &device,
        json!([running_entry_put(&device, 1, &entry, "d1")]),
    )
    .await;

    h.upload_ok(
        &device,
        json!([
            patch(
                2,
                "time_entries",
                &entry,
                json!({
                    "end_time": "2026-09-01T10:00:00.000Z",
                    "duration_ms": 3600000,
                    "heartbeat_at": null,
                    "owner_device_id": null,
                    "updated_at": "2026-09-01T10:00:00.000Z"
                })
            ),
            // Same keys as a heartbeat, but the entry is no longer running.
            patch(
                3,
                "time_entries",
                &entry,
                json!({ "duration_ms": 3000000, "updated_at": "2026-09-02T08:00:00.000Z" })
            ),
        ]),
    )
    .await;

    let log: Vec<Value> = h.log("time_entries", &entry).await;
    let op_ids: Vec<&Value> = log.iter().map(|e| &e["op_id"]).collect();
    assert_eq!(op_ids, [&json!(1), &json!(2), &json!(3)]);
    assert_eq!(
        h.row("time_entries", &entry).await.unwrap()["duration_ms"],
        3000000
    );
}

#[tokio::test]
async fn a_delete_logs_the_row_it_removed_as_previous() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("delete-log"), "desktop");
    let tag_link = new_id("task-tag");
    h.upload_ok(
        &device,
        json!([put(
            1,
            "task_tags",
            &tag_link,
            json!({ "task_id": device.task, "tag_id": device.tag })
        )]),
    )
    .await;

    let results = h
        .upload_ok(&device, json!([delete(2, "task_tags", &tag_link)]))
        .await;

    assert_eq!(results, vec![applied()]);
    let log = h.log("task_tags", &tag_link).await;
    assert_eq!(log.len(), 2);
    assert_eq!(log[1]["operation"], "DELETE");
    assert_eq!(log[1]["changed"], json!({}));
    assert_eq!(
        log[1]["previous"],
        json!({ "id": tag_link, "task_id": device.task, "tag_id": device.tag })
    );
}

#[tokio::test]
async fn an_ignored_op_is_logged_ignored() {
    let h = Harness::start().await;
    let user = unique_user_id("ignored-log");
    let device = h.device(&user, "desktop");
    let ghost = new_id("ghost");

    let results = h
        .upload_ok(&device, json!([delete(1, "task_tags", &ghost)]))
        .await;

    assert_eq!(
        results,
        vec![json!({ "status": "ignored", "reason": "no such row" })]
    );
    let log = h.log("task_tags", &ghost).await;
    assert_eq!(log.len(), 1);
    assert_eq!(log[0]["status"], "ignored");
}
