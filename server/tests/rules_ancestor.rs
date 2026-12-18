//! A row landing under an already-deleted ancestor — created or moved there
//! by a device that was offline when the ancestor was deleted — is written
//! deleted, with the ancestor's `deleted_at` and a `cascade` log row of its
//! own. An explicit restore is exempt, and only the caller's own ancestors
//! count.

mod common;

use common::tree::{
    client_put, entry_put, note_put, project_put, seed, soft_delete, task_put, workspace_put,
    Branch, DELETED_AT,
};
use common::unique_user_id;
use common::upload::{applied, new_id, patch, with_metadata, Harness};
use serde_json::{json, Value};

/// The row's log: the op's own row, then the `cascade` row for the delete
/// the server wrote onto it, under the same op.
async fn assert_inherited_delete_logged(
    h: &Harness,
    table: &str,
    id: &str,
    op_id: i64,
    deleted_at: &str,
) {
    let log = h.log(table, id).await;
    let own = &log[log.len() - 2];
    let cascade = &log[log.len() - 1];
    assert_eq!(own["status"], "applied", "{table}: {log:#?}");
    assert_eq!(own["op_id"], op_id);
    assert_eq!(cascade["status"], "cascade", "{table}: {log:#?}");
    assert_eq!(cascade["op_id"], op_id);
    assert_eq!(cascade["changed"], json!({ "deleted_at": deleted_at }));
    assert_eq!(cascade["previous"], json!({ "deleted_at": null }));
}

#[tokio::test]
async fn a_project_that_arrives_after_its_client_was_deleted_arrives_deleted() {
    let h = Harness::start().await;
    let user = unique_user_id("late-project");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &desktop, &workspace, &[&branch]).await;
    h.upload_ok(
        &desktop,
        json!([soft_delete(99, "clients", &branch.client)]),
    )
    .await;

    let late = new_id("project");
    let results = h
        .upload_ok(
            &laptop,
            json!([project_put(1, &late, &workspace, Some(&branch.client))]),
        )
        .await;

    assert_eq!(results, vec![applied()]);
    let row = h.row("projects", &late).await.expect("the project exists");
    assert_eq!(row["deleted_at"], DELETED_AT);
    assert_eq!(row["name"], "Project");
    assert_inherited_delete_logged(&h, "projects", &late, 1, DELETED_AT).await;
    assert_eq!(
        h.log("projects", &late).await[0]["changed"]["deleted_at"],
        Value::Null,
        "the op's own row is as sent"
    );
}

#[tokio::test]
async fn a_task_under_a_project_deleted_by_cascade_arrives_deleted_and_so_does_its_entry() {
    let h = Harness::start().await;
    let user = unique_user_id("late-task");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &desktop, &workspace, &[&branch]).await;
    h.upload_ok(
        &desktop,
        json!([soft_delete(99, "clients", &branch.client)]),
    )
    .await;

    let (late_task, late_entry) = (new_id("task"), new_id("entry"));
    let results = h
        .upload_ok(
            &laptop,
            json!([
                task_put(1, &late_task, &branch.project),
                entry_put(2, &late_entry, &late_task)
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), applied()]);
    assert_eq!(
        h.row("tasks", &late_task).await.unwrap()["deleted_at"],
        DELETED_AT
    );
    assert_eq!(
        h.row("time_entries", &late_entry).await.unwrap()["deleted_at"],
        DELETED_AT
    );
    assert_inherited_delete_logged(&h, "tasks", &late_task, 1, DELETED_AT).await;
    assert_inherited_delete_logged(&h, "time_entries", &late_entry, 2, DELETED_AT).await;
}

#[tokio::test]
async fn a_row_under_a_deleted_workspace_arrives_deleted_but_keeps_its_own_delete_if_it_has_one() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("late-client"), "desktop");
    let workspace = new_id("workspace");
    h.upload_ok(
        &device,
        json!([
            workspace_put(1, &workspace),
            soft_delete(2, "workspaces", &workspace)
        ]),
    )
    .await;

    let (late_client, own_delete) = (new_id("client"), new_id("project"));
    let mut already_deleted = project_put(4, &own_delete, &workspace, None);
    already_deleted["data"]["deleted_at"] = json!("2026-09-04T00:00:00.000Z");
    h.upload_ok(
        &device,
        json!([client_put(3, &late_client, &workspace), already_deleted]),
    )
    .await;

    assert_eq!(
        h.row("clients", &late_client).await.unwrap()["deleted_at"],
        DELETED_AT
    );
    assert_eq!(
        h.row("projects", &own_delete).await.unwrap()["deleted_at"],
        "2026-09-04T00:00:00.000Z"
    );
    assert_eq!(
        h.log("projects", &own_delete).await.len(),
        1,
        "no cascade row for a row that deleted itself"
    );
}

#[tokio::test]
async fn another_users_deleted_parent_is_no_parent_for_an_arriving_row() {
    let h = Harness::start().await;
    let alice = h.device(&unique_user_id("ancestor-alice"), "desktop");
    let mallory = h.device(&unique_user_id("ancestor-mallory"), "desktop");
    let workspace = new_id("workspace");
    h.upload_ok(
        &mallory,
        json!([
            workspace_put(1, &workspace),
            soft_delete(2, "workspaces", &workspace)
        ]),
    )
    .await;

    let client = new_id("client");
    let results = h
        .upload_ok(&alice, json!([client_put(1, &client, &workspace)]))
        .await;

    // Neither deleted by Mallory's delete nor stored under her workspace.
    assert_eq!(results[0]["status"], "rejected");
    assert_eq!(results[0]["code"], 409);
    assert!(h.row("clients", &client).await.is_none());
}

#[tokio::test]
async fn an_offline_move_of_a_live_task_into_a_project_deleted_meanwhile_deletes_the_task_and_its_entries(
) {
    let h = Harness::start().await;
    let user = unique_user_id("move-task");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let workspace = new_id("workspace");
    let (doomed, kept) = (Branch::new(), Branch::new());
    seed(&h, &desktop, &workspace, &[&doomed, &kept]).await;
    let (second_entry, sibling_task, sibling_entry) =
        (new_id("entry"), new_id("task"), new_id("entry"));
    h.upload_ok(
        &desktop,
        json!([
            entry_put(50, &second_entry, &kept.task),
            task_put(51, &sibling_task, &kept.project),
            entry_put(52, &sibling_entry, &sibling_task),
            soft_delete(99, "projects", &doomed.project),
        ]),
    )
    .await;

    let moved = patch(
        1,
        "tasks",
        &kept.task,
        json!({ "project_id": doomed.project, "updated_at": "2026-09-06T00:00:00.000Z" }),
    );
    let results = h.upload_ok(&laptop, json!([moved])).await;

    assert_eq!(results, vec![applied()]);
    let row = h.row("tasks", &kept.task).await.expect("the task exists");
    assert_eq!(row["project_id"], doomed.project.as_str());
    assert_eq!(row["deleted_at"], DELETED_AT);
    assert_inherited_delete_logged(&h, "tasks", &kept.task, 1, DELETED_AT).await;
    for entry in [&kept.entry, &second_entry] {
        let row = h
            .row("time_entries", entry)
            .await
            .expect("the entry exists");
        assert_eq!(
            row["deleted_at"], DELETED_AT,
            "the moved task's hours go with it"
        );
        assert_eq!(row["updated_at"], DELETED_AT);
        let log = h.log("time_entries", entry).await;
        let cascade = log.last().expect("a cascade log row");
        assert_eq!(cascade["status"], "cascade");
        assert_eq!(cascade["op_id"], 1);
        assert_eq!(cascade["client_id"], laptop.client_id.as_str());
        assert_eq!(cascade["previous"], json!({ "deleted_at": null }));
    }
    assert_eq!(
        h.row("time_entries", &sibling_entry).await.unwrap()["deleted_at"],
        Value::Null
    );
    assert_eq!(
        h.row("tasks", &sibling_task).await.unwrap()["deleted_at"],
        Value::Null
    );
}

#[tokio::test]
async fn an_offline_move_of_an_entry_onto_a_deleted_task_deletes_the_entry_and_other_patches_do_not(
) {
    let h = Harness::start().await;
    let user = unique_user_id("move-entry");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let workspace = new_id("workspace");
    let (doomed, kept) = (Branch::new(), Branch::new());
    seed(&h, &desktop, &workspace, &[&doomed, &kept]).await;
    let task_deleted_at = "2026-09-05T15:00:00.000Z";
    h.upload_ok(
        &desktop,
        json!([patch(
            99,
            "tasks",
            &doomed.task,
            json!({ "deleted_at": task_deleted_at, "updated_at": task_deleted_at })
        )]),
    )
    .await;

    let results = h
        .upload_ok(
            &laptop,
            json!([
                patch(
                    1,
                    "time_entries",
                    &kept.entry,
                    json!({ "task_id": doomed.task })
                ),
                patch(
                    2,
                    "time_entries",
                    &doomed.entry,
                    json!({ "note": "no move, no rule" })
                ),
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), applied()]);
    assert_eq!(
        h.row("time_entries", &kept.entry).await.unwrap()["deleted_at"],
        task_deleted_at
    );
    assert_inherited_delete_logged(&h, "time_entries", &kept.entry, 1, task_deleted_at).await;
    assert_eq!(
        h.row("time_entries", &doomed.entry).await.unwrap()["deleted_at"],
        Value::Null
    );
}

#[tokio::test]
async fn a_restore_put_under_a_deleted_ancestor_stays_restored() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("restore-under-deleted"), "desktop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &device, &workspace, &[&branch]).await;
    h.upload_ok(
        &device,
        json!([soft_delete(99, "projects", &branch.project)]),
    )
    .await;

    let restore = with_metadata(task_put(100, &branch.task, &branch.project), "restore");
    let results = h.upload_ok(&device, json!([restore])).await;

    assert_eq!(results, vec![applied()]);
    assert_eq!(
        h.row("tasks", &branch.task).await.unwrap()["deleted_at"],
        Value::Null
    );
    let log = h.log("tasks", &branch.task).await;
    assert_eq!(
        log.last().unwrap()["status"],
        "applied",
        "no cascade row: {log:#?}"
    );
}

#[tokio::test]
async fn a_re_sent_put_that_arrived_deleted_is_answered_from_the_log_not_applied_again() {
    let h = Harness::start().await;
    let user = unique_user_id("late-project-resend");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &desktop, &workspace, &[&branch]).await;
    h.upload_ok(
        &desktop,
        json!([soft_delete(99, "clients", &branch.client)]),
    )
    .await;
    let late = new_id("project");
    let batch = json!([project_put(1, &late, &workspace, Some(&branch.client))]);
    h.upload_ok(&laptop, batch.clone()).await;
    h.upload_ok(
        &desktop,
        json!([patch(
            100,
            "projects",
            &late,
            json!({ "name": "Renamed later" })
        )]),
    )
    .await;
    let logged = h.log_count(&user).await;

    let again = h.upload_ok(&laptop, batch).await;

    assert_eq!(again, vec![applied()]);
    assert_eq!(
        h.row("projects", &late).await.unwrap()["name"],
        "Renamed later"
    );
    assert_eq!(h.log_count(&user).await, logged);
}

#[tokio::test]
async fn a_note_landing_under_a_deleted_project_is_written_deleted() {
    let h = Harness::start().await;
    let user = unique_user_id("late-note");
    let desktop = h.device(&user, "desktop");
    let laptop = h.device(&user, "laptop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &desktop, &workspace, &[&branch]).await;
    h.upload_ok(
        &desktop,
        json!([soft_delete(99, "projects", &branch.project)]),
    )
    .await;

    let (late, alive) = (new_id("note"), new_id("note"));
    let results = h
        .upload_ok(
            &laptop,
            json!([
                note_put(1, &late, &workspace, None, Some(&branch.project)),
                note_put(2, &alive, &workspace, None, None),
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), applied()]);
    assert_eq!(
        h.row("notes", &late).await.unwrap()["deleted_at"],
        DELETED_AT
    );
    assert_inherited_delete_logged(&h, "notes", &late, 1, DELETED_AT).await;
    assert_eq!(
        h.row("notes", &alive).await.unwrap()["deleted_at"],
        serde_json::Value::Null,
        "a note under no deleted ancestor stays alive"
    );
}

#[tokio::test]
async fn a_note_landing_under_a_deleted_client_or_workspace_is_written_deleted() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("late-note-client"), "desktop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &device, &workspace, &[&branch]).await;
    h.upload_ok(&device, json!([soft_delete(98, "clients", &branch.client)]))
        .await;
    let (under_client, under_workspace) = (new_id("note"), new_id("note"));
    let gone_workspace = new_id("workspace");
    h.upload_ok(
        &device,
        json!([
            workspace_put(1, &gone_workspace),
            soft_delete(2, "workspaces", &gone_workspace),
            note_put(3, &under_client, &workspace, Some(&branch.client), None),
            note_put(4, &under_workspace, &gone_workspace, None, None),
        ]),
    )
    .await;

    for id in [&under_client, &under_workspace] {
        assert_eq!(h.row("notes", id).await.unwrap()["deleted_at"], DELETED_AT);
    }
}
