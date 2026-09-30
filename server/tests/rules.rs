//! The conflict rules that decide a single row: deleting wins (unless the
//! op is an explicit restore), a stop beats a late heartbeat (while a
//! finished entry's duration can still be corrected), and a back-fill never
//! overwrites a newer server copy — and when it does win, it still writes
//! only the columns it sent. The cascade and the deleted-ancestor rule are
//! in `rules_cascade.rs`.

mod common;

use common::unique_user_id;
use common::upload::{
    applied, ignored, link_put, new_id, patch, put, running_entry_put, task_put, with_metadata,
    Harness,
};
use serde_json::json;

const DELETED_AT: &str = "2026-09-03T10:00:00.000Z";

async fn deleted_task(h: &Harness, device: &common::upload::Device, task: &str) {
    h.upload_ok(
        device,
        json!([
            task_put(device, 1, task, "Original"),
            patch(
                2,
                "tasks",
                task,
                json!({ "deleted_at": DELETED_AT, "updated_at": DELETED_AT })
            ),
        ]),
    )
    .await;
}

#[tokio::test]
async fn an_update_arriving_after_a_delete_does_not_resurrect_the_row_but_its_other_columns_apply()
{
    let h = Harness::start().await;
    let user = unique_user_id("delete-wins");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let task = new_id("task");
    deleted_task(&h, &desktop, &task).await;

    // The laptop never saw the delete: its edit still carries `deleted_at: null`.
    let results = h
        .upload_ok(
            &laptop,
            json!([patch(
                1,
                "tasks",
                &task,
                json!({
                    "title": "Edited offline",
                    "deleted_at": null,
                    "updated_at": "2026-09-04T08:00:00.000Z"
                })
            )]),
        )
        .await;

    assert_eq!(results, vec![applied()]);
    let row = h.row("tasks", &task).await.expect("the task exists");
    assert_eq!(row["deleted_at"], DELETED_AT, "deleting wins");
    assert_eq!(
        row["title"], "Edited offline",
        "the rest of the edit still applies"
    );
    assert_eq!(row["updated_at"], "2026-09-04T08:00:00.000Z");

    // The history never claims an undelete that was not made.
    let log = h.log("tasks", &task).await;
    let edit = log.last().expect("the edit is logged");
    assert_eq!(edit["status"], "applied");
    assert_eq!(
        edit["changed"],
        json!({ "title": "Edited offline", "updated_at": "2026-09-04T08:00:00.000Z" })
    );
    assert_eq!(
        edit["previous"],
        json!({ "title": "Original", "updated_at": DELETED_AT })
    );
}

#[tokio::test]
async fn a_re_sent_edit_whose_undelete_was_dropped_is_answered_from_the_log_not_applied_again() {
    let h = Harness::start().await;
    let user = unique_user_id("delete-wins-resend");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let task = new_id("task");
    deleted_task(&h, &desktop, &task).await;
    let stale = json!([patch(
        1,
        "tasks",
        &task,
        json!({ "title": "Stale", "deleted_at": null })
    )]);
    h.upload_ok(&laptop, stale.clone()).await;
    h.upload_ok(
        &desktop,
        json!([patch(3, "tasks", &task, json!({ "title": "Later" }))]),
    )
    .await;
    let logged = h.log_count(&user).await;

    let again = h.upload_ok(&laptop, stale).await;

    assert_eq!(again, vec![applied()]);
    assert_eq!(
        h.row("tasks", &task).await.unwrap()["title"],
        "Later",
        "the re-send changes nothing"
    );
    assert_eq!(h.log_count(&user).await, logged);
}

#[tokio::test]
async fn an_op_that_would_only_undelete_is_ignored_for_put_and_patch() {
    let h = Harness::start().await;
    let user = unique_user_id("undelete-only");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let task = new_id("task");
    deleted_task(&h, &desktop, &task).await;
    let before = h.row("tasks", &task).await;

    let mut stale_put = task_put(&laptop, 2, &task, "Original");
    stale_put["data"]["updated_at"] = json!("2026-09-05T08:00:00.000Z");
    let bare_put = put(
        4,
        "tasks",
        &task,
        json!({ "deleted_at": null, "updated_at": "2026-09-06T08:00:00.000Z" }),
    );
    let results = h
        .upload_ok(
            &laptop,
            json!([
                patch(
                    1,
                    "tasks",
                    &task,
                    json!({ "deleted_at": null, "updated_at": "2026-09-04T08:00:00.000Z" })
                ),
                patch(3, "tasks", &task, json!({ "deleted_at": null })),
                stale_put,
                bare_put,
            ]),
        )
        .await;

    assert_eq!(results[0], ignored("deleted rows stay deleted"));
    assert_eq!(results[1], ignored("deleted rows stay deleted"));
    // A whole-row PUT names other columns too, so it applies — minus the undelete.
    assert_eq!(results[2], applied());
    assert_eq!(results[3], ignored("deleted rows stay deleted"));
    let row = h.row("tasks", &task).await.expect("the task exists");
    assert_eq!(row["deleted_at"], DELETED_AT);
    assert_eq!(row["title"], before.unwrap()["title"]);
    let log = h.log("tasks", &task).await;
    assert_eq!(log[2]["status"], "ignored");
    assert_eq!(log[4]["operation"], "PUT");
    assert_eq!(
        log[4]["changed"].get("deleted_at"),
        None,
        "the dropped undelete is not logged"
    );
    assert_eq!(log[4]["changed"]["title"], "Original");
}

#[tokio::test]
async fn a_restore_does_resurrect_the_row() {
    let h = Harness::start().await;
    let user = unique_user_id("restore");
    let device = h.device(&user, "desktop");
    let task = new_id("task");
    deleted_task(&h, &device, &task).await;

    let restore = with_metadata(
        patch(
            3,
            "tasks",
            &task,
            json!({ "deleted_at": null, "updated_at": "2026-09-04T08:00:00.000Z" }),
        ),
        "restore",
    );
    let results = h.upload_ok(&device, json!([restore])).await;

    assert_eq!(results, vec![applied()]);
    let row = h.row("tasks", &task).await.expect("the task exists");
    assert_eq!(row["deleted_at"], json!(null));
    assert_eq!(row["updated_at"], "2026-09-04T08:00:00.000Z");
}

fn stop(op_id: i64, entry: &str) -> serde_json::Value {
    patch(
        op_id,
        "time_entries",
        entry,
        json!({
            "end_time": "2026-09-01T10:00:00.000Z",
            "duration_ms": 3600000,
            "heartbeat_at": null,
            "owner_device_id": null,
            "updated_at": "2026-09-01T10:00:00.000Z"
        }),
    )
}

#[tokio::test]
async fn a_heartbeat_or_claim_after_a_stop_leaves_the_entry_as_the_stop_wrote_it() {
    let h = Harness::start().await;
    let user = unique_user_id("late-heartbeat");
    let owner = h.device(&user, "owner");
    let other = h.device(&user, "other");
    let entry = new_id("entry");
    h.upload_ok(
        &owner,
        json!([running_entry_put(&owner, 1, &entry, "d1"), stop(2, &entry)]),
    )
    .await;

    let results = h
        .upload_ok(
            &owner,
            json!([
                // The owner's bank, queued before the stop but arriving after it.
                patch(
                    3,
                    "time_entries",
                    &entry,
                    json!({
                        "duration_ms": 3700000,
                        "heartbeat_at": "2026-09-01T10:01:40.000Z",
                        "updated_at": "2026-09-01T10:01:40.000Z"
                    })
                ),
            ]),
        )
        .await;
    let claim = h
        .upload_ok(
            &other,
            json!([patch(
                1,
                "time_entries",
                &entry,
                json!({
                    "owner_device_id": "d2",
                    "heartbeat_at": "2026-09-01T10:02:00.000Z",
                    "updated_at": "2026-09-01T10:02:00.000Z"
                })
            )]),
        )
        .await;

    assert_eq!(results, vec![ignored("entry already stopped")]);
    assert_eq!(claim, vec![ignored("entry already stopped")]);
    let row = h
        .row("time_entries", &entry)
        .await
        .expect("the entry exists");
    assert_eq!(row["duration_ms"], 3600000);
    assert_eq!(row["heartbeat_at"], json!(null));
    assert_eq!(row["owner_device_id"], json!(null));
    assert_eq!(row["end_time"], "2026-09-01T10:00:00.000Z");
    assert_eq!(row["updated_at"], "2026-09-01T10:00:00.000Z");
}

#[tokio::test]
async fn a_finished_entrys_duration_correction_still_applies() {
    let h = Harness::start().await;
    let user = unique_user_id("correction");
    let device = h.device(&user, "desktop");
    let entry = new_id("entry");
    h.upload_ok(
        &device,
        json!([running_entry_put(&device, 1, &entry, "d1"), stop(2, &entry)]),
    )
    .await;

    let results = h
        .upload_ok(
            &device,
            json!([patch(
                3,
                "time_entries",
                &entry,
                json!({
                    "duration_ms": 2700000,
                    "updated_at": "2026-09-02T08:00:00.000Z"
                })
            )]),
        )
        .await;

    assert_eq!(results, vec![applied()]);
    let row = h
        .row("time_entries", &entry)
        .await
        .expect("the entry exists");
    assert_eq!(row["duration_ms"], 2700000);
    assert_eq!(row["heartbeat_at"], json!(null));
}

#[tokio::test]
async fn a_heartbeat_on_a_running_entry_still_applies() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("running-beat"), "desktop");
    let entry = new_id("entry");
    h.upload_ok(
        &device,
        json!([running_entry_put(&device, 1, &entry, "d1")]),
    )
    .await;

    let results = h
        .upload_ok(
            &device,
            json!([patch(
                2,
                "time_entries",
                &entry,
                json!({
                    "duration_ms": 15000,
                    "heartbeat_at": "2026-09-01T09:00:15.000Z",
                    "updated_at": "2026-09-01T09:00:15.000Z"
                })
            )]),
        )
        .await;

    assert_eq!(results, vec![applied()]);
    assert_eq!(
        h.row("time_entries", &entry).await.unwrap()["duration_ms"],
        15000
    );
}

#[tokio::test]
async fn an_older_back_fill_leaves_the_newer_server_row_alone() {
    let h = Harness::start().await;
    let user = unique_user_id("backfill-older");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let task = new_id("task");
    h.upload_ok(
        &desktop,
        json!([
            task_put(&desktop, 1, &task, "Original"),
            patch(
                2,
                "tasks",
                &task,
                json!({ "title": "Newer", "updated_at": "2026-09-10T10:00:00.000Z" })
            ),
        ]),
    )
    .await;
    let before = h.row("tasks", &task).await;

    let mut older = task_put(&laptop, 1, &task, "Three weeks stale");
    older["data"]["updated_at"] = json!("2026-09-05T10:00:00.000Z");
    let mut same = task_put(&laptop, 2, &task, "Same instant");
    same["data"]["updated_at"] = json!("2026-09-10T10:00:00.000Z");
    let results = h
        .upload_ok(
            &laptop,
            json!([
                with_metadata(older, "backfill"),
                with_metadata(same, "backfill")
            ]),
        )
        .await;

    assert_eq!(
        results,
        vec![
            ignored("server copy is newer"),
            ignored("server copy is newer")
        ]
    );
    assert_eq!(h.row("tasks", &task).await, before);
}

#[tokio::test]
async fn a_newer_back_fill_updates_only_the_columns_it_sent() {
    let h = Harness::start().await;
    let user = unique_user_id("backfill-newer");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let task = new_id("task");
    h.upload_ok(
        &desktop,
        json!([
            task_put(&desktop, 1, &task, "Original"),
            patch(
                2,
                "tasks",
                &task,
                json!({ "notes": "Server notes", "updated_at": "2026-09-02T10:00:00.000Z" })
            ),
        ]),
    )
    .await;

    // An older app that never had a `notes` column back-fills the rest of the row.
    let mut newer = task_put(&laptop, 1, &task, "Laptop title");
    newer["data"]["done"] = json!(1);
    newer["data"]["updated_at"] = json!("2026-09-03T10:00:00.000Z");
    newer["data"].as_object_mut().unwrap().remove("notes");
    let results = h
        .upload_ok(&laptop, json!([with_metadata(newer, "backfill")]))
        .await;

    assert_eq!(results, vec![applied()]);
    let row = h.row("tasks", &task).await.expect("the task exists");
    assert_eq!(row["title"], "Laptop title");
    assert_eq!(row["done"], 1);
    assert_eq!(row["updated_at"], "2026-09-03T10:00:00.000Z");
    assert_eq!(
        row["notes"], "Server notes",
        "a column the back-fill did not send is untouched"
    );
}

#[tokio::test]
async fn a_back_fill_of_a_row_the_server_lacks_is_inserted() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("backfill-new"), "desktop");
    let task = new_id("task");

    let results = h
        .upload_ok(
            &device,
            json!([with_metadata(
                task_put(&device, 1, &task, "Only local"),
                "backfill"
            )]),
        )
        .await;

    assert_eq!(results, vec![applied()]);
    assert_eq!(h.row("tasks", &task).await.unwrap()["title"], "Only local");
}

#[tokio::test]
async fn a_back_filled_link_compares_linked_at_and_a_back_filled_task_tag_is_already_present() {
    let h = Harness::start().await;
    let user = unique_user_id("backfill-joins");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let (link, tag_link) = (new_id("link"), new_id("task-tag"));
    let external = new_id("ext");
    h.upload_ok(
        &desktop,
        json!([
            link_put(1, &link, &desktop.task, "linear", &external),
            put(
                2,
                "task_tags",
                &tag_link,
                json!({ "task_id": desktop.task, "tag_id": desktop.tag })
            ),
        ]),
    )
    .await;

    let mut older = link_put(1, &link, &desktop.task, "linear", &external);
    older["data"]["identifier"] = json!("OLD-1");
    older["data"]["linked_at"] = json!("2026-08-01T10:00:00.000Z");
    let mut newer = link_put(2, &link, &desktop.task, "linear", &external);
    newer["data"]["identifier"] = json!("NEW-1");
    newer["data"]["linked_at"] = json!("2026-09-02T10:00:00.000Z");
    let tag_again = put(
        3,
        "task_tags",
        &tag_link,
        json!({ "task_id": desktop.task, "tag_id": desktop.tag }),
    );
    let results = h
        .upload_ok(
            &laptop,
            json!([
                with_metadata(older, "backfill"),
                with_metadata(newer, "backfill"),
                with_metadata(tag_again, "backfill"),
            ]),
        )
        .await;

    assert_eq!(
        results,
        vec![
            ignored("server copy is newer"),
            applied(),
            ignored("already present")
        ]
    );
    let row = h.row("task_links", &link).await.expect("the link exists");
    assert_eq!(row["identifier"], "NEW-1");
    assert_eq!(row["linked_at"], "2026-09-02T10:00:00.000Z");
}
