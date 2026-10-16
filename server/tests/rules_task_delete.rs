//! A task deleted outright — the app's "delete for good". Whatever still
//! names it on the server goes with it, also rows another device sent before
//! the delete arrived, and its subtasks move up to where it was. A task with
//! a running timer is not deleted.

mod common;

use common::tree::{entry_put, seed, task_put, Branch, CREATED};
use common::unique_user_id;
use common::upload::{applied, delete, new_id, put, Harness};
use serde_json::json;

fn running_entry_put(op_id: i64, id: &str, task: &str) -> serde_json::Value {
    put(
        op_id,
        "time_entries",
        id,
        json!({
            "task_id": task, "start_time": CREATED, "end_time": null, "duration_ms": 0,
            "created_at": CREATED, "updated_at": CREATED, "deleted_at": null
        }),
    )
}

#[tokio::test]
async fn deleting_a_task_deletes_what_still_names_it_and_keeps_other_tasks_rows() {
    let h = Harness::start().await;
    let user = unique_user_id("task-delete");
    let device = h.device(&user, "desktop");
    let workspace = new_id("workspace");
    let (doomed, kept) = (Branch::new(), Branch::new());
    seed(&h, &device, &workspace, &[&doomed, &kept]).await;

    // another device's rows, sent before the delete: one more entry, a tag
    // assignment and the issue link
    let late_entry = new_id("late-entry");
    let tag = new_id("tag");
    let tag_row = new_id("task-tag");
    let link = new_id("link");
    let results = h
        .upload_ok(
            &device,
            json!([
                entry_put(50, &late_entry, &doomed.task),
                put(
                    51,
                    "tags",
                    &tag,
                    json!({
                        "workspace_id": workspace, "name": "urgent", "color": "#f00",
                        "created_at": CREATED, "updated_at": CREATED, "deleted_at": null
                    })
                ),
                put(
                    52,
                    "task_tags",
                    &tag_row,
                    json!({ "task_id": doomed.task, "tag_id": tag })
                ),
                put(
                    53,
                    "task_links",
                    &link,
                    json!({
                        "task_id": doomed.task, "source": "linear", "external_id": "uuid-1",
                        "identifier": "ENG-1", "url": "https://linear.app/x/issue/ENG-1",
                        "linked_at": CREATED
                    })
                ),
            ]),
        )
        .await;
    assert!(results.iter().all(|r| r == &applied()), "{results:?}");

    // the deleting device knew only its own entry
    let results = h
        .upload_ok(
            &device,
            json!([
                delete(98, "time_entries", &doomed.entry),
                delete(99, "tasks", &doomed.task)
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), applied()]);
    for (table, id) in [
        ("tasks", &doomed.task),
        ("time_entries", &doomed.entry),
        ("time_entries", &late_entry),
        ("task_tags", &tag_row),
        ("task_links", &link),
    ] {
        assert!(
            h.row(table, id).await.is_none(),
            "{table} {id} should be gone"
        );
    }
    for (table, id) in [
        ("time_entries", &late_entry),
        ("task_tags", &tag_row),
        ("task_links", &link),
    ] {
        let log = h.log(table, id).await;
        let cascade = log.last().expect("a cascade log row");
        assert_eq!(cascade["status"], "cascade", "{table}");
        assert_eq!(cascade["operation"], "DELETE", "{table}");
        assert_eq!(cascade["op_id"], 99);
    }
    assert!(h.row("tags", &tag).await.is_some(), "the tag itself stays");
    for (table, id) in kept.rows() {
        assert!(h.row(table, id).await.is_some(), "{table} of another task");
    }
}

#[tokio::test]
async fn deleting_a_task_moves_its_subtasks_up_to_where_it_was() {
    let h = Harness::start().await;
    let user = unique_user_id("task-delete-children");
    let device = h.device(&user, "desktop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &device, &workspace, &[&branch]).await;
    let child = new_id("child");
    let mut child_op = task_put(60, &child, &branch.project);
    child_op["data"]["parent_id"] = json!(branch.task);
    h.upload_ok(&device, json!([child_op])).await;

    let results = h
        .upload_ok(
            &device,
            json!([
                delete(98, "time_entries", &branch.entry),
                delete(99, "tasks", &branch.task)
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), applied()]);
    let moved = h.row("tasks", &child).await.expect("the subtask stays");
    assert_eq!(moved["parent_id"], serde_json::Value::Null);
    let log = h.log("tasks", &child).await;
    let cascade = log.last().expect("a cascade log row");
    assert_eq!(cascade["status"], "cascade");
    assert_eq!(cascade["changed"], json!({ "parent_id": null }));
    assert_eq!(cascade["previous"], json!({ "parent_id": branch.task }));
}

#[tokio::test]
async fn a_task_with_a_running_timer_is_not_deleted() {
    let h = Harness::start().await;
    let user = unique_user_id("task-delete-running");
    let device = h.device(&user, "desktop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &device, &workspace, &[&branch]).await;
    let running = new_id("running");
    h.upload_ok(
        &device,
        json!([running_entry_put(70, &running, &branch.task)]),
    )
    .await;

    let results = h
        .upload_ok(&device, json!([delete(99, "tasks", &branch.task)]))
        .await;

    assert_eq!(
        results,
        vec![
            json!({ "status": "rejected", "code": 409, "reason": "a timer is running on the task" })
        ]
    );
    assert!(h.row("tasks", &branch.task).await.is_some());
    assert!(h.row("time_entries", &running).await.is_some());
    assert!(h.row("time_entries", &branch.entry).await.is_some());
}
