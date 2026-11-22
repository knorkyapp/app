//! `POST /sync/upload`: updates are patches, so different columns merge and
//! a stale device cannot touch a column it did not send; the same column is
//! last-arrival-wins with the loser kept as `previous`; a bad op is rejected
//! alone while the rest of its batch applies; and the same batch twice
//! changes nothing and logs nothing new.

mod common;

use common::unique_user_id;
use common::upload::{applied, new_id, patch, put, statuses, task_put, Harness};
use serde_json::{json, Value};

#[tokio::test]
async fn two_devices_changing_different_columns_both_survive() {
    let h = Harness::start().await;
    let user = unique_user_id("merge");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let task = new_id("task");

    h.upload_ok(&desktop, json!([task_put(&desktop, 1, &task, "Original")]))
        .await;
    let a = h
        .upload_ok(
            &desktop,
            json!([patch(
                2,
                "tasks",
                &task,
                json!({ "title": "Desktop title" })
            )]),
        )
        .await;
    let b = h
        .upload_ok(
            &laptop,
            json!([patch(1, "tasks", &task, json!({ "notes": "Laptop notes" }))]),
        )
        .await;

    assert_eq!(a, vec![applied()]);
    assert_eq!(b, vec![applied()]);
    let row = h.row("tasks", &task).await.expect("the task exists");
    assert_eq!(row["title"], "Desktop title");
    assert_eq!(row["notes"], "Laptop notes");
    assert_eq!(row["user_id"], user.as_str());
}

#[tokio::test]
async fn the_same_column_goes_to_the_later_arrival_and_the_earlier_value_is_logged_as_previous() {
    let h = Harness::start().await;
    let user = unique_user_id("same-column");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let task = new_id("task");

    h.upload_ok(&desktop, json!([task_put(&desktop, 1, &task, "Original")]))
        .await;
    h.upload_ok(
        &desktop,
        json!([patch(
            2,
            "tasks",
            &task,
            json!({ "title": "First", "updated_at": "2026-09-02T10:00:00.000Z" })
        )]),
    )
    .await;
    h.upload_ok(
        &laptop,
        json!([patch(
            7,
            "tasks",
            &task,
            json!({ "title": "Second", "updated_at": "2026-09-01T12:00:00.000Z" })
        )]),
    )
    .await;

    let row = h.row("tasks", &task).await.expect("the task exists");
    assert_eq!(
        row["title"], "Second",
        "arrival order decides, not the device clock"
    );

    let log = h.log("tasks", &task).await;
    assert_eq!(
        log.len(),
        3,
        "the insert and both patches are logged: {log:#?}"
    );
    assert_eq!(log[0]["status"], "applied");
    assert_eq!(log[0]["operation"], "PUT");
    assert_eq!(
        log[0]["previous"],
        Value::Null,
        "a new row has no previous values"
    );
    assert_eq!(
        log[1]["previous"],
        json!({ "title": "Original", "updated_at": "2026-09-01T10:00:00.000Z" })
    );
    assert_eq!(
        log[2]["changed"],
        json!({ "title": "Second", "updated_at": "2026-09-01T12:00:00.000Z" })
    );
    assert_eq!(
        log[2]["previous"],
        json!({ "title": "First", "updated_at": "2026-09-02T10:00:00.000Z" })
    );
    assert_eq!(log[2]["operation"], "PATCH");
    assert_eq!(log[2]["device_id"], laptop.device_id.as_str());
    assert_eq!(log[2]["client_id"], laptop.client_id.as_str());
    assert_eq!(log[2]["op_id"], 7);
    assert_eq!(log[2]["user_id"], user.as_str());
    assert!(
        log[2]["client_time"]
            .as_str()
            .is_some_and(|t| t.starts_with("2026-09-01T12:00:00")),
        "client_time comes from the op's updated_at: {}",
        log[2]["client_time"]
    );
}

#[tokio::test]
async fn a_stale_device_patching_one_column_changes_no_other_column() {
    let h = Harness::start().await;
    let user = unique_user_id("stale");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let task = new_id("task");

    h.upload_ok(&desktop, json!([task_put(&desktop, 1, &task, "Original")]))
        .await;
    h.upload_ok(
        &desktop,
        json!([patch(
            2,
            "tasks",
            &task,
            json!({ "notes": "Written last week", "done": 1, "estimate_minutes": 90, "updated_at": "2026-09-21T09:00:00.000Z" })
        )]),
    )
    .await;
    let before = h.row("tasks", &task).await.expect("the task exists");

    // Three weeks offline: its copy still has the original notes, done = 0
    // and no estimate, but a patch names only what it changed.
    let results = h
        .upload_ok(
            &laptop,
            json!([patch(
                1,
                "tasks",
                &task,
                json!({ "title": "Renamed offline" })
            )]),
        )
        .await;

    assert_eq!(results, vec![applied()]);
    let after = h.row("tasks", &task).await.expect("the task exists");
    let mut expected = before.clone();
    expected["title"] = json!("Renamed offline");
    assert_eq!(after, expected);
}

#[tokio::test]
async fn an_unknown_column_rejects_that_op_alone_and_logs_it_rejected() {
    let h = Harness::start().await;
    let user = unique_user_id("unknown-column");
    let device = h.device(&user, "desktop");
    let task = new_id("task");
    h.upload_ok(&device, json!([task_put(&device, 1, &task, "Original")]))
        .await;

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(2, "tasks", &task, json!({ "title": "From op 1" })),
                patch(
                    3,
                    "tasks",
                    &task,
                    json!({ "notes": "must not land", "nope": 1 })
                ),
                patch(4, "tasks", &task, json!({ "done": 1 })),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["applied", "rejected", "applied"]);
    assert_eq!(results[1]["code"], 400);
    assert!(
        results[1]["reason"].as_str().unwrap().contains("nope"),
        "{}",
        results[1]
    );
    let row = h.row("tasks", &task).await.expect("the task exists");
    assert_eq!(row["title"], "From op 1");
    assert_eq!(row["done"], 1);
    assert_eq!(row["notes"], "", "no part of the rejected op lands");

    let rejected: Vec<Value> = h
        .log("tasks", &task)
        .await
        .into_iter()
        .filter(|entry| entry["status"] == "rejected")
        .collect();
    assert_eq!(rejected.len(), 1);
    assert_eq!(rejected[0]["op_id"], 3);
    assert_eq!(
        rejected[0]["changed"],
        json!({ "notes": "must not land", "nope": 1 })
    );
}

#[tokio::test]
async fn an_unknown_table_rejects_that_op_alone() {
    let h = Harness::start().await;
    let user = unique_user_id("unknown-table");
    let device = h.device(&user, "desktop");
    let (first, last) = (new_id("task"), new_id("task"));

    let results = h
        .upload_ok(
            &device,
            json!([
                task_put(&device, 1, &first, "First"),
                put(2, "nope", &new_id("nope"), json!({ "title": "x" })),
                task_put(&device, 3, &last, "Last"),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["applied", "rejected", "applied"]);
    assert_eq!(results[1]["code"], 400);
    assert!(h.row("tasks", &first).await.is_some());
    assert!(h.row("tasks", &last).await.is_some());
}

#[tokio::test]
async fn a_value_of_the_wrong_type_rejects_that_op_alone() {
    let h = Harness::start().await;
    let user = unique_user_id("wrong-type");
    let device = h.device(&user, "desktop");
    let entry = new_id("entry");
    let task = new_id("task");
    h.upload_ok(
        &device,
        json!([common::upload::running_entry_put(&device, 1, &entry, "d1")]),
    )
    .await;

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(2, "time_entries", &entry, json!({ "note": "kept" })),
                patch(
                    3,
                    "time_entries",
                    &entry,
                    json!({ "duration_ms": "three hours" })
                ),
                task_put(&device, 4, &task, "After"),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["applied", "rejected", "applied"]);
    assert_eq!(results[1]["code"], 400);
    assert!(
        results[1]["reason"]
            .as_str()
            .unwrap()
            .contains("duration_ms"),
        "{}",
        results[1]
    );
    let row = h
        .row("time_entries", &entry)
        .await
        .expect("the entry exists");
    assert_eq!(row["duration_ms"], 0);
    assert_eq!(row["note"], "kept");
    assert!(h.row("tasks", &task).await.is_some());
}

#[tokio::test]
async fn a_database_error_rejects_that_op_alone_and_the_rest_of_the_batch_commits() {
    let h = Harness::start().await;
    let user = unique_user_id("db-error");
    let device = h.device(&user, "desktop");
    let (first, broken, last) = (new_id("task"), new_id("task"), new_id("task"));

    // `title` is NOT NULL: Postgres, not validation, refuses op 2.
    let results = h
        .upload_ok(
            &device,
            json!([
                task_put(&device, 1, &first, "First"),
                put(2, "tasks", &broken, json!({ "project_id": device.project, "title": null, "created_at": "x", "updated_at": "x" })),
                task_put(&device, 3, &last, "Last"),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["applied", "rejected", "applied"]);
    assert_eq!(results[1]["code"], 400);
    let reason = results[1]["reason"].as_str().unwrap();
    assert!(
        reason.contains("title") && !reason.contains('\n'),
        "{reason}"
    );
    assert!(h.row("tasks", &first).await.is_some());
    assert!(h.row("tasks", &broken).await.is_none());
    assert!(h.row("tasks", &last).await.is_some());
    let log = h.log("tasks", &broken).await;
    assert_eq!(log.len(), 1);
    assert_eq!(log[0]["status"], "rejected");
}

#[tokio::test]
async fn malformed_ops_are_rejected_alone() {
    let h = Harness::start().await;
    let user = unique_user_id("malformed");
    let device = h.device(&user, "desktop");
    let task = new_id("task");
    let other = new_id("task");
    h.upload_ok(&device, json!([task_put(&device, 1, &task, "Original")]))
        .await;

    let results = h
        .upload_ok(
            &device,
            json!([
                { "opId": 2, "op": "MERGE", "table": "tasks", "id": task, "data": { "title": "x" } },
                patch(3, "tasks", &task, json!({ "id": "hijacked" })),
                patch(4, "tasks", &task, json!("not an object")),
                { "op": "PATCH", "table": "tasks", "id": task, "data": { "title": "no opId" } },
                task_put(&device, 5, &other, "Fine"),
            ]),
        )
        .await;

    assert_eq!(
        statuses(&results),
        ["rejected", "rejected", "rejected", "rejected", "applied"]
    );
    assert!(
        results[..4].iter().all(|r| r["code"] == 400),
        "{results:#?}"
    );
    let row = h.row("tasks", &task).await.expect("the task keeps its id");
    assert_eq!(row["title"], "Original");
}

#[tokio::test]
async fn the_same_batch_posted_twice_leaves_the_tables_and_the_log_unchanged() {
    let h = Harness::start().await;
    let user = unique_user_id("twice");
    let device = h.device(&user, "desktop");
    let (task, link, tag_link) = (new_id("task"), new_id("link"), new_id("task-tag"));
    let batch = json!([
        task_put(&device, 1, &task, "Original"),
        patch(2, "tasks", &task, json!({ "title": "Renamed", "done": 1 })),
        common::upload::link_put(3, &link, &task, "linear", &new_id("ext")),
        put(
            4,
            "task_tags",
            &tag_link,
            json!({ "task_id": task, "tag_id": device.tag })
        ),
        common::upload::delete(5, "task_tags", &tag_link),
        patch(6, "tasks", &task, json!({ "nope": 1 })),
    ]);

    let first = h.upload_ok(&device, batch.clone()).await;
    assert_eq!(
        statuses(&first),
        ["applied", "applied", "applied", "applied", "applied", "rejected"]
    );
    let tables_before = (
        h.row("tasks", &task).await,
        h.row("task_links", &link).await,
    );
    let log_before = h.log_count(&user).await;

    let second = h.upload_ok(&device, batch).await;

    assert_eq!(second.len(), 6);
    assert_eq!(second[5]["status"], "rejected");
    assert_eq!(
        (
            h.row("tasks", &task).await,
            h.row("task_links", &link).await
        ),
        tables_before
    );
    assert!(h.row("task_tags", &tag_link).await.is_none());
    assert_eq!(
        h.log_count(&user).await,
        log_before,
        "a re-sent batch logs nothing new"
    );
    assert_eq!(log_before, 6);
}

/// Imported from a backup that keeps only the tracker's own issue id: the link
/// arrives without its identifier and URL, which a later PATCH fills in once
/// the tracker is connected.
#[tokio::test]
async fn a_link_may_arrive_without_its_details_and_get_them_later() {
    let h = Harness::start().await;
    let user = unique_user_id("bare-link");
    let device = h.device(&user, "desktop");
    let (task, link) = (new_id("task"), new_id("link"));

    let results = h
        .upload_ok(
            &device,
            json!([
                task_put(&device, 1, &task, "Imported"),
                put(
                    2,
                    "task_links",
                    &link,
                    json!({
                        "task_id": task,
                        "source": "linear",
                        "external_id": new_id("uuid"),
                        "linked_at": "2026-10-05T10:00:00.000Z"
                    })
                ),
            ]),
        )
        .await;
    assert_eq!(statuses(&results), ["applied", "applied"], "{results:?}");
    let row = h.row("task_links", &link).await.expect("the link exists");
    assert_eq!(row["identifier"], Value::Null);
    assert_eq!(row["url"], Value::Null);

    let filled = h
        .upload_ok(
            &device,
            json!([patch(
                3,
                "task_links",
                &link,
                json!({ "identifier": "ENG-214", "url": "https://linear.app/x/ENG-214" })
            )]),
        )
        .await;
    assert_eq!(statuses(&filled), ["applied"]);
    let row = h.row("task_links", &link).await.expect("the link exists");
    assert_eq!(row["identifier"], "ENG-214");
}

/// A break references nothing: it is accepted on its own and closed by a
/// PATCH.
#[tokio::test]
async fn a_break_is_stored_and_closed_without_any_parent() {
    let h = Harness::start().await;
    let user = unique_user_id("break");
    let device = h.device(&user, "desktop");
    let brk = new_id("break");

    let started = h
        .upload_ok(
            &device,
            json!([put(
                1,
                "breaks",
                &brk,
                json!({
                    "start_time": "2026-10-09T12:00:00.000Z",
                    "owner_device_id": "desktop",
                    "created_at": "2026-10-09T12:00:00.000Z",
                    "updated_at": "2026-10-09T12:00:00.000Z"
                })
            )]),
        )
        .await;
    assert_eq!(statuses(&started), ["applied"], "{started:?}");
    let row = h.row("breaks", &brk).await.expect("the break exists");
    assert_eq!(row["end_time"], Value::Null);
    assert_eq!(row["note"], "");

    let ended = h
        .upload_ok(
            &device,
            json!([patch(
                2,
                "breaks",
                &brk,
                json!({ "end_time": "2026-10-09T12:30:00.000Z" })
            )]),
        )
        .await;
    assert_eq!(statuses(&ended), ["applied"]);
    let row = h.row("breaks", &brk).await.unwrap();
    assert_eq!(row["end_time"], "2026-10-09T12:30:00.000Z");
}

/// A working day references nothing either, and two rows for one day are both
/// kept: two devices offline each write one, and the app reads the newest.
#[tokio::test]
async fn working_days_need_no_parent_and_two_rows_may_share_a_day() {
    let h = Harness::start().await;
    let user = unique_user_id("working-day");
    let device = h.device(&user, "desktop");
    let (first, second) = (new_id("working-day"), new_id("working-day"));
    let row = |working: i64, at: &str| {
        json!({
            "day": "2026-10-05",
            "working": working,
            "created_at": at,
            "updated_at": at
        })
    };

    let saved = h
        .upload_ok(
            &device,
            json!([
                put(
                    1,
                    "working_days",
                    &first,
                    row(0, "2026-10-09T10:00:00.000Z")
                ),
                put(
                    2,
                    "working_days",
                    &second,
                    row(1, "2026-10-09T11:00:00.000Z")
                ),
            ]),
        )
        .await;
    assert_eq!(statuses(&saved), ["applied", "applied"], "{saved:?}");
    assert_eq!(h.row("working_days", &first).await.unwrap()["working"], 0);
    assert_eq!(h.row("working_days", &second).await.unwrap()["working"], 1);

    let changed = h
        .upload_ok(
            &device,
            json!([patch(
                3,
                "working_days",
                &first,
                json!({ "working": 1, "updated_at": "2026-10-09T12:00:00.000Z" })
            )]),
        )
        .await;
    assert_eq!(statuses(&changed), ["applied"]);
    assert_eq!(h.row("working_days", &first).await.unwrap()["working"], 1);
}

/// A dashboard widget belongs to the account and references nothing: it is
/// stored as sent, a patch moves it, and a delete is soft and stays.
#[tokio::test]
async fn dashboard_widgets_need_no_parent_and_stay_deleted() {
    let h = Harness::start().await;
    let user = unique_user_id("dashboard-widget");
    let device = h.device(&user, "desktop");
    let widget = new_id("widget");
    let at = "2026-11-22T10:00:00.000Z";

    let saved = h
        .upload_ok(
            &device,
            json!([put(
                1,
                "dashboard_widgets",
                &widget,
                json!({
                    "title": "Hours this week",
                    "spec": "{\"root\":\"a\",\"elements\":{}}",
                    "layout": "{\"x\":0,\"y\":0,\"w\":4,\"h\":2}",
                    "catalog_version": 1,
                    "created_at": at,
                    "updated_at": at
                })
            )]),
        )
        .await;
    assert_eq!(statuses(&saved), ["applied"], "{saved:?}");
    let row = h.row("dashboard_widgets", &widget).await.unwrap();
    assert_eq!(row["title"], "Hours this week");
    assert_eq!(row["catalog_version"], 1);

    let moved = h
        .upload_ok(
            &device,
            json!([
                patch(
                    2,
                    "dashboard_widgets",
                    &widget,
                    json!({
                        "layout": "{\"x\":4,\"y\":0,\"w\":4,\"h\":2}",
                        "updated_at": "2026-11-22T11:00:00.000Z"
                    })
                ),
                patch(
                    3,
                    "dashboard_widgets",
                    &widget,
                    json!({
                        "deleted_at": "2026-11-22T12:00:00.000Z",
                        "updated_at": "2026-11-22T12:00:00.000Z"
                    })
                ),
                patch(
                    4,
                    "dashboard_widgets",
                    &widget,
                    json!({
                        "deleted_at": null,
                        "updated_at": "2026-11-22T13:00:00.000Z"
                    })
                ),
            ]),
        )
        .await;
    assert_eq!(
        statuses(&moved),
        ["applied", "applied", "ignored"],
        "{moved:?}"
    );
    let row = h.row("dashboard_widgets", &widget).await.unwrap();
    assert_eq!(row["layout"], "{\"x\":4,\"y\":0,\"w\":4,\"h\":2}");
    assert_eq!(row["deleted_at"], "2026-11-22T12:00:00.000Z");
}
