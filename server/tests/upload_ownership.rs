//! `POST /sync/upload` across users and unique indexes: an op on another
//! user's row is `403` for that op only and leaves the row untouched, and a
//! pair a local unique index would refuse is rejected `409` on the server
//! (per user — another user may hold the same pair).

mod common;

use common::unique_user_id;
use common::upload::{applied, delete, link_put, new_id, patch, put, statuses, task_put, Harness};
use serde_json::json;

#[tokio::test]
async fn another_users_row_is_403_for_that_op_only_and_stays_untouched() {
    let h = Harness::start().await;
    let alice = h.device(&unique_user_id("alice"), "alice");
    let bob = h.device(&unique_user_id("bob"), "bob");
    let alices_task = new_id("task");
    let bobs_task = new_id("task");
    h.upload_ok(
        &alice,
        json!([task_put(&alice, 1, &alices_task, "Alice's")]),
    )
    .await;
    let before = h
        .row("tasks", &alices_task)
        .await
        .expect("Alice's task exists");

    let results = h
        .upload_ok(
            &bob,
            json!([
                patch(1, "tasks", &alices_task, json!({ "title": "Bob was here" })),
                task_put(&bob, 2, &bobs_task, "Bob's"),
                put(3, "tasks", &alices_task, json!({ "title": "Bob's upsert", "project_id": bob.project, "created_at": "x", "updated_at": "x" })),
                delete(4, "tasks", &alices_task),
                patch(5, "tasks", &bobs_task, json!({ "done": 1 })),
            ]),
        )
        .await;

    assert_eq!(
        statuses(&results),
        ["rejected", "applied", "rejected", "rejected", "applied"]
    );
    for rejected in [&results[0], &results[2], &results[3]] {
        assert_eq!(rejected["code"], 403, "{rejected}");
    }
    assert_eq!(h.row("tasks", &alices_task).await, Some(before));
    let bobs = h.row("tasks", &bobs_task).await.expect("Bob's task exists");
    assert_eq!(bobs["user_id"], bob.user_id.as_str());
    assert_eq!(bobs["done"], 1);

    let alice_log = h.log("tasks", &alices_task).await;
    let bobs_entries: Vec<_> = alice_log
        .iter()
        .filter(|e| e["user_id"] == bob.user_id.as_str())
        .collect();
    assert_eq!(
        bobs_entries.len(),
        3,
        "Bob's rejected ops are logged under Bob"
    );
    assert!(bobs_entries.iter().all(|e| e["status"] == "rejected"));
}

#[tokio::test]
async fn a_patch_for_a_row_nobody_has_is_ignored() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("ghost"), "desktop");

    let results = h
        .upload_ok(
            &device,
            json!([patch(1, "tasks", &new_id("ghost"), json!({ "title": "x" }))]),
        )
        .await;

    assert_eq!(
        results,
        vec![json!({ "status": "ignored", "reason": "no such row" })]
    );
}

// One issue may be linked to several tasks (server migration 0023): the
// app warns, and the server keeps both links.
#[tokio::test]
async fn a_second_task_linked_to_the_same_issue_is_applied() {
    let h = Harness::start().await;
    let user = unique_user_id("links");
    let device = h.device(&user, "desktop");
    let (task_a, task_b) = (new_id("task"), new_id("task"));
    let (first_link, second_link) = (new_id("link"), new_id("link"));
    let external = new_id("ext");
    h.upload_ok(
        &device,
        json!([
            task_put(&device, 101, &task_a, "A"),
            task_put(&device, 102, &task_b, "B")
        ]),
    )
    .await;

    let results = h
        .upload_ok(
            &device,
            json!([
                link_put(1, &first_link, &task_a, "linear", &external),
                link_put(2, &second_link, &task_b, "linear", &external),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["applied", "applied"]);
    assert!(h.row("task_links", &first_link).await.is_some());
    assert!(h.row("task_links", &second_link).await.is_some());

    // Someone else may link the same issue too.
    let other = h.device(&unique_user_id("links-other"), "other");
    let theirs = h
        .upload_ok(
            &other,
            json!([link_put(
                1,
                &new_id("link"),
                &other.task,
                "linear",
                &external
            )]),
        )
        .await;
    assert_eq!(theirs, vec![applied()]);
}

// An issue and the pull requests that solve it: a task holds any number of
// links, one tracker or several.
#[tokio::test]
async fn a_second_link_for_the_same_task_and_source_is_applied() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("links-task"), "desktop");
    let task = &device.task;

    let results = h
        .upload_ok(
            &device,
            json!([
                link_put(1, &new_id("link"), task, "linear", &new_id("ext")),
                link_put(2, &new_id("link"), task, "linear", &new_id("ext")),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["applied", "applied"]);
}

// A tag given to a task twice, as two devices can while offline: the pair is
// unique, so the second is refused `409` and the op after it still applies.
#[tokio::test]
async fn a_second_tag_assignment_for_the_same_pair_is_409() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("tags"), "desktop");
    let (first, second, after) = (new_id("tt"), new_id("tt"), new_id("task"));
    let pair = json!({ "task_id": device.task, "tag_id": device.tag });

    let results = h
        .upload_ok(
            &device,
            json!([
                put(1, "task_tags", &first, pair.clone()),
                put(2, "task_tags", &second, pair),
                task_put(&device, 3, &after, "After the conflict"),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["applied", "rejected", "applied"]);
    assert_eq!(results[1]["code"], 409);
    assert!(h.row("task_tags", &first).await.is_some());
    assert!(h.row("task_tags", &second).await.is_none());
    assert!(h.row("tasks", &after).await.is_some());
}
