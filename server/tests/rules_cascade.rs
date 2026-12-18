//! Deleting something with descendants: soft-deleting a workspace, client
//! or project soft-deletes the same user's live descendants exactly as the
//! app's own `delete_workspace` / `delete_client` do, each with a `cascade`
//! log row. Rows arriving under a deleted ancestor are in
//! `rules_ancestor.rs`.

mod common;

use common::tree::{
    assert_alive, assert_deleted, entry_put, note_put, project_put, seed, soft_delete, task_put,
    Branch, DELETED_AT,
};
use common::unique_user_id;
use common::upload::{applied, new_id, patch, with_metadata, Harness};
use serde_json::json;

#[tokio::test]
async fn soft_deleting_a_client_soft_deletes_its_projects_tasks_and_entries_and_not_another_clients(
) {
    let h = Harness::start().await;
    let user = unique_user_id("cascade-client");
    let device = h.device(&user, "desktop");
    let workspace = new_id("workspace");
    let (doomed, kept) = (Branch::new(), Branch::new());
    seed(&h, &device, &workspace, &[&doomed, &kept]).await;

    let results = h
        .upload_ok(&device, json!([soft_delete(99, "clients", &doomed.client)]))
        .await;

    assert_eq!(results, vec![applied()]);
    assert_deleted(&h, "clients", &doomed.client, DELETED_AT).await;
    for (table, id) in doomed.rows() {
        assert_deleted(&h, table, id, DELETED_AT).await;
        let log = h.log(table, id).await;
        let cascade = log.last().expect("a cascade log row");
        assert_eq!(cascade["status"], "cascade", "{table}");
        assert_eq!(cascade["previous"], json!({ "deleted_at": null }));
        assert_eq!(cascade["changed"]["deleted_at"], DELETED_AT);
        assert_eq!(cascade["op_id"], 99);
        assert_eq!(cascade["client_id"], device.client_id.as_str());
    }
    assert_alive(&h, "workspaces", &workspace).await;
    assert_alive(&h, "clients", &kept.client).await;
    for (table, id) in kept.rows() {
        assert_alive(&h, table, id).await;
    }
}

#[tokio::test]
async fn the_cascade_never_touches_another_users_rows_that_name_the_same_parent() {
    let h = Harness::start().await;
    let alice = h.device(&unique_user_id("cascade-alice"), "desktop");
    let mallory = h.device(&unique_user_id("cascade-mallory"), "desktop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &alice, &workspace, &[&branch]).await;
    // The API refuses such a row (its parents are not Mallory's), so it is
    // written straight into Postgres.
    let foreign = new_id("foreign-project");
    sqlx::query(
        "INSERT INTO projects (id, workspace_id, client_id, name, color, created_at, updated_at, user_id) \
         VALUES ($1, $2, $3, 'Foreign', '#000', $4, $4, $5)",
    )
    .bind(&foreign)
    .bind(&workspace)
    .bind(&branch.client)
    .bind(common::tree::CREATED)
    .bind(&mallory.user_id)
    .execute(&h.pool)
    .await
    .expect("writing Mallory's project");

    h.upload_ok(&alice, json!([soft_delete(99, "clients", &branch.client)]))
        .await;

    assert_deleted(&h, "projects", &branch.project, DELETED_AT).await;
    assert_alive(&h, "projects", &foreign).await;
}

#[tokio::test]
async fn soft_deleting_a_workspace_soft_deletes_its_clients_projects_tasks_and_entries() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("cascade-workspace"), "desktop");
    let (workspace, other_workspace) = (new_id("workspace"), new_id("workspace"));
    let (branch, other) = (Branch::new(), Branch::new());
    seed(&h, &device, &workspace, &[&branch]).await;
    seed(&h, &device, &other_workspace, &[&other]).await;
    let clientless = new_id("project");
    h.upload_ok(
        &device,
        json!([project_put(50, &clientless, &workspace, None)]),
    )
    .await;

    h.upload_ok(&device, json!([soft_delete(99, "workspaces", &workspace)]))
        .await;

    assert_deleted(&h, "clients", &branch.client, DELETED_AT).await;
    assert_deleted(&h, "projects", &clientless, DELETED_AT).await;
    for (table, id) in branch.rows() {
        assert_deleted(&h, table, id, DELETED_AT).await;
    }
    assert_eq!(
        h.log("clients", &branch.client).await.last().unwrap()["status"],
        "cascade"
    );
    assert_alive(&h, "clients", &other.client).await;
    for (table, id) in other.rows() {
        assert_alive(&h, table, id).await;
    }
}

#[tokio::test]
async fn soft_deleting_a_project_soft_deletes_its_tasks_and_entries_and_already_deleted_rows_keep_their_delete(
) {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("cascade-project"), "desktop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &device, &workspace, &[&branch]).await;
    let (earlier_task, earlier_entry) = (new_id("task"), new_id("entry"));
    let earlier = "2026-09-02T09:00:00.000Z";
    h.upload_ok(
        &device,
        json!([
            task_put(60, &earlier_task, &branch.project),
            entry_put(61, &earlier_entry, &earlier_task),
            patch(
                62,
                "tasks",
                &earlier_task,
                json!({ "deleted_at": earlier, "updated_at": earlier })
            ),
        ]),
    )
    .await;

    h.upload_ok(
        &device,
        json!([soft_delete(99, "projects", &branch.project)]),
    )
    .await;

    assert_deleted(&h, "tasks", &branch.task, DELETED_AT).await;
    assert_deleted(&h, "time_entries", &branch.entry, DELETED_AT).await;
    // Like the app, entries under an already-deleted task are swept up too.
    assert_deleted(&h, "time_entries", &earlier_entry, DELETED_AT).await;
    assert_deleted(&h, "tasks", &earlier_task, earlier).await;
    assert_eq!(
        h.log("tasks", &earlier_task).await.len(),
        2,
        "no cascade row for an already-deleted task"
    );
    assert_alive(&h, "clients", &branch.client).await;
}

#[tokio::test]
async fn deleting_an_already_deleted_parent_again_cascades_nothing() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("cascade-twice"), "desktop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &device, &workspace, &[&branch]).await;
    h.upload_ok(
        &device,
        json!([soft_delete(98, "projects", &branch.project)]),
    )
    .await;
    // Restore the task by hand; re-deleting the project must not touch it.
    h.upload_ok(
        &device,
        json!([with_metadata(
            patch(99, "tasks", &branch.task, json!({ "deleted_at": null })),
            "restore"
        )]),
    )
    .await;

    h.upload_ok(
        &device,
        json!([patch(
            100,
            "projects",
            &branch.project,
            json!({ "deleted_at": "2026-09-06T00:00:00.000Z" })
        )]),
    )
    .await;

    assert_alive(&h, "tasks", &branch.task).await;
}

#[tokio::test]
async fn a_deleted_client_takes_its_notes_and_its_projects_notes() {
    let h = Harness::start().await;
    let alice = h.device(&unique_user_id("cascade-notes"), "desktop");
    let mallory = h.device(&unique_user_id("cascade-notes-other"), "desktop");
    let workspace = new_id("workspace");
    let (doomed, kept) = (Branch::new(), Branch::new());
    seed(&h, &alice, &workspace, &[&doomed, &kept]).await;
    let (own, under_project, other_client, other_project, workspace_note) = (
        new_id("note"),
        new_id("note"),
        new_id("note"),
        new_id("note"),
        new_id("note"),
    );
    h.upload_ok(
        &alice,
        json!([
            note_put(60, &own, &workspace, Some(&doomed.client), None),
            note_put(61, &under_project, &workspace, None, Some(&doomed.project)),
            note_put(62, &other_client, &workspace, Some(&kept.client), None),
            note_put(63, &other_project, &workspace, None, Some(&kept.project)),
            note_put(64, &workspace_note, &workspace, None, None),
        ]),
    )
    .await;
    // The API refuses a note under a client that is not Mallory's, so it is
    // written straight into Postgres.
    let foreign = new_id("foreign-note");
    sqlx::query(
        "INSERT INTO notes (id, workspace_id, client_id, type, title, body, body_rev, note_date, \
         created_at, updated_at, user_id) VALUES ($1, $2, $3, 'normal', 'T', 'B', 'r1', \
         '2026-09-01', $4, $4, $5)",
    )
    .bind(&foreign)
    .bind(&workspace)
    .bind(&doomed.client)
    .bind(common::tree::CREATED)
    .bind(&mallory.user_id)
    .execute(&h.pool)
    .await
    .expect("writing Mallory's note");

    h.upload_ok(&alice, json!([soft_delete(99, "clients", &doomed.client)]))
        .await;

    for id in [&own, &under_project] {
        assert_deleted(&h, "notes", id, DELETED_AT).await;
        let cascade = h.log("notes", id).await.pop().expect("a cascade log row");
        assert_eq!(cascade["status"], "cascade");
        assert_eq!(cascade["op_id"], 99);
    }
    for id in [&other_client, &other_project, &workspace_note, &foreign] {
        assert_alive(&h, "notes", id).await;
    }
}

#[tokio::test]
async fn a_deleted_project_takes_its_notes_and_a_deleted_workspace_all_of_them() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("cascade-notes-up"), "desktop");
    let workspace = new_id("workspace");
    let branch = Branch::new();
    seed(&h, &device, &workspace, &[&branch]).await;
    let (project_note, client_note) = (new_id("note"), new_id("note"));
    h.upload_ok(
        &device,
        json!([
            note_put(60, &project_note, &workspace, None, Some(&branch.project)),
            note_put(61, &client_note, &workspace, Some(&branch.client), None),
        ]),
    )
    .await;

    h.upload_ok(
        &device,
        json!([soft_delete(98, "projects", &branch.project)]),
    )
    .await;
    assert_deleted(&h, "notes", &project_note, DELETED_AT).await;
    assert_alive(&h, "notes", &client_note).await;

    h.upload_ok(&device, json!([soft_delete(99, "workspaces", &workspace)]))
        .await;
    assert_deleted(&h, "notes", &client_note, DELETED_AT).await;
}
