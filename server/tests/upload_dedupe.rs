//! A re-sent op — same client, same op id, same table, row and data as one
//! already applied — is answered from the change log and not written again,
//! so a batch re-sent after a lost response cannot undo a change another
//! device made in between. Anything else with a reused op id, and anything
//! that was rejected, is evaluated afresh.

mod common;

use common::unique_user_id;
use common::upload::{applied, delete, link_put, new_id, patch, statuses, task_put, Harness};
use serde_json::json;

#[tokio::test]
async fn a_re_sent_batch_does_not_overwrite_a_later_change_from_another_device() {
    let h = Harness::start().await;
    let user = unique_user_id("resend");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let task = new_id("task");
    let batch = json!([
        task_put(&desktop, 1, &task, "Original"),
        patch(2, "tasks", &task, json!({ "title": "Desktop" })),
    ]);
    h.upload_ok(&desktop, batch.clone()).await;
    h.upload_ok(
        &laptop,
        json!([patch(1, "tasks", &task, json!({ "title": "Laptop" }))]),
    )
    .await;
    let log_before = h.log_count(&user).await;

    // The desktop never saw its response, so it sends the same batch again.
    let results = h.upload_ok(&desktop, batch).await;

    assert_eq!(results, vec![applied(), applied()]);
    assert_eq!(h.row("tasks", &task).await.unwrap()["title"], "Laptop");
    assert_eq!(h.log_count(&user).await, log_before);
}

#[tokio::test]
async fn a_re_sent_ignored_op_is_answered_ignored() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("resend-ignored"), "desktop");
    let batch = json!([delete(1, "task_tags", &new_id("ghost"))]);

    h.upload_ok(&device, batch.clone()).await;
    let again = h.upload_ok(&device, batch).await;

    assert_eq!(statuses(&again), ["ignored"]);
}

#[tokio::test]
async fn a_reused_op_id_with_different_data_is_applied() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("reused-op-id"), "desktop");
    let task = new_id("task");
    h.upload_ok(&device, json!([task_put(&device, 1, &task, "Original")]))
        .await;
    h.upload_ok(
        &device,
        json!([patch(2, "tasks", &task, json!({ "title": "One" }))]),
    )
    .await;

    // Op ids restarted (e.g. after a local reset): same id, new change.
    let results = h
        .upload_ok(
            &device,
            json!([patch(2, "tasks", &task, json!({ "title": "Two" }))]),
        )
        .await;

    assert_eq!(results, vec![applied()]);
    assert_eq!(h.row("tasks", &task).await.unwrap()["title"], "Two");
}

#[tokio::test]
async fn the_same_op_from_another_client_is_not_a_duplicate() {
    let h = Harness::start().await;
    let user = unique_user_id("other-client");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let task = new_id("task");
    h.upload_ok(&desktop, json!([task_put(&desktop, 1, &task, "Original")]))
        .await;
    h.upload_ok(
        &desktop,
        json!([patch(2, "tasks", &task, json!({ "title": "Same" }))]),
    )
    .await;
    h.upload_ok(
        &laptop,
        json!([patch(2, "tasks", &task, json!({ "title": "Other" }))]),
    )
    .await;

    h.upload_ok(
        &laptop,
        json!([patch(3, "tasks", &task, json!({ "title": "Same" }))]),
    )
    .await;
    let results = h
        .upload_ok(
            &laptop,
            json!([patch(2, "tasks", &task, json!({ "title": "Other" }))]),
        )
        .await;

    assert_eq!(results, vec![applied()]);
    assert_eq!(
        h.row("tasks", &task).await.unwrap()["title"],
        "Same",
        "the laptop's own re-send is deduped"
    );
    assert_eq!(
        h.log("tasks", &task).await.len(),
        4,
        "the desktop's op 2 did not hide the laptop's op 2"
    );
}

#[tokio::test]
async fn a_re_sent_rejected_op_is_evaluated_again_and_its_log_row_updated() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("resend-rejected"), "desktop");
    let (first, second) = (new_id("link"), new_id("link"));
    let external = new_id("ext");
    let (task_a, task_b) = (new_id("task"), new_id("task"));
    h.upload_ok(
        &device,
        json!([
            task_put(&device, 101, &task_a, "A"),
            task_put(&device, 102, &task_b, "B")
        ]),
    )
    .await;
    h.upload_ok(
        &device,
        json!([link_put(1, &first, &task_a, "linear", &external)]),
    )
    .await;
    let conflict = json!([link_put(2, &second, &task_b, "linear", &external)]);
    assert_eq!(
        statuses(&h.upload_ok(&device, conflict.clone()).await),
        ["rejected"]
    );

    h.upload_ok(&device, json!([delete(3, "task_links", &first)]))
        .await;
    let results = h.upload_ok(&device, conflict).await;

    assert_eq!(results, vec![applied()]);
    assert!(h.row("task_links", &second).await.is_some());
    let log = h.log("task_links", &second).await;
    assert_eq!(log.len(), 1);
    assert_eq!(
        log[0]["status"], "applied",
        "the rejected row now says what happened"
    );
}
