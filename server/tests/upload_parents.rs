//! `POST /sync/upload` refuses a row whose parent this user does not have
//! (`apply::parents`): `409 "its parent is missing"`, for that op alone. A
//! parent earlier in the same batch counts; one refused earlier in the
//! batch does not, so its children are refused with it instead of being
//! kept as orphans.

mod common;

use common::tree::{client_put, note_put, project_put, task_put, workspace_put};
use common::unique_user_id;
use common::upload::{applied, new_id, patch, put, statuses, Harness};
use serde_json::{json, Value};

fn missing_parent() -> Value {
    json!({ "status": "rejected", "code": 409, "reason": "its parent is missing" })
}

#[tokio::test]
async fn a_child_whose_parent_is_missing_is_409_alone() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("orphan"), "desktop");
    let (orphan, fine) = (new_id("project"), new_id("project"));

    let results = h
        .upload_ok(
            &device,
            json!([
                project_put(1, &orphan, &new_id("never-uploaded"), None),
                project_put(2, &fine, &device.workspace, None),
            ]),
        )
        .await;

    assert_eq!(results, vec![missing_parent(), applied()]);
    assert!(h.row("projects", &orphan).await.is_none());
    assert!(h.row("projects", &fine).await.is_some());
    assert_eq!(h.log("projects", &orphan).await[0]["status"], "rejected");
}

#[tokio::test]
async fn a_parent_earlier_in_the_same_batch_counts() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("same-batch"), "desktop");
    let (workspace, client, project, task) = (
        new_id("workspace"),
        new_id("client"),
        new_id("project"),
        new_id("task"),
    );

    let results = h
        .upload_ok(
            &device,
            json!([
                workspace_put(1, &workspace),
                client_put(2, &client, &workspace),
                project_put(3, &project, &workspace, Some(&client)),
                task_put(4, &task, &project),
            ]),
        )
        .await;

    assert_eq!(statuses(&results), ["applied"; 4]);
    assert!(h.row("tasks", &task).await.is_some());
}

#[tokio::test]
async fn the_children_of_a_refused_parent_are_refused_with_it() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("refused-parent"), "desktop");
    let (client, project, task) = (new_id("client"), new_id("project"), new_id("task"));
    let mut refused = client_put(1, &client, &device.workspace);
    refused["data"]["name"] = json!("Acme\u{0}");

    let results = h
        .upload_ok(
            &device,
            json!([
                refused,
                project_put(2, &project, &device.workspace, Some(&client)),
                task_put(3, &task, &project),
            ]),
        )
        .await;

    assert_eq!(results[0]["status"], "rejected");
    assert_eq!(
        results[0]["code"], 400,
        "the parent's own refusal: {}",
        results[0]
    );
    assert_eq!(results[1..], [missing_parent(), missing_parent()]);
    for (table, id) in [
        ("clients", &client),
        ("projects", &project),
        ("tasks", &task),
    ] {
        assert!(
            h.row(table, id).await.is_none(),
            "{table} {id} is not stored"
        );
    }
}

#[tokio::test]
async fn a_patch_moving_a_row_under_a_missing_parent_is_409_and_a_real_move_applies() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("move"), "desktop");
    let task = new_id("task");
    h.upload_ok(&device, json!([task_put(1, &task, &device.project)]))
        .await;
    let other_project = new_id("project");
    h.upload_ok(
        &device,
        json!([project_put(2, &other_project, &device.workspace, None)]),
    )
    .await;

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(3, "tasks", &task, json!({ "project_id": new_id("gone") })),
                patch(4, "tasks", &task, json!({ "parent_id": new_id("gone") })),
                patch(
                    5,
                    "tasks",
                    &task,
                    json!({ "project_id": other_project, "parent_id": null })
                ),
            ]),
        )
        .await;

    assert_eq!(results, vec![missing_parent(), missing_parent(), applied()]);
    assert_eq!(
        h.row("tasks", &task).await.unwrap()["project_id"],
        other_project.as_str()
    );
}

#[tokio::test]
async fn another_users_row_is_no_parent() {
    let h = Harness::start().await;
    let alice = h.device(&unique_user_id("parent-alice"), "desktop");
    let mallory = h.device(&unique_user_id("parent-mallory"), "desktop");
    let task = new_id("task");

    let results = h
        .upload_ok(&mallory, json!([task_put(1, &task, &alice.project)]))
        .await;
    // And once Alice's project does exist, it is still not Mallory's.
    h.seed_fixture_parents(&alice).await;
    let again = h
        .upload_ok(&mallory, json!([task_put(2, &task, &alice.project)]))
        .await;

    assert_eq!(results, vec![missing_parent()]);
    assert_eq!(again, vec![missing_parent()]);
    assert!(h.row("tasks", &task).await.is_none());
}

/// A task field of a client or a project must name one this user has: the
/// field would otherwise show nowhere, and every device would fail its
/// foreign-key check on it.
#[tokio::test]
async fn a_task_field_of_a_missing_client_or_project_is_409() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("field-scope"), "desktop");
    let (client, project) = (new_id("client"), new_id("project"));
    let field = |op_id: i64, id: &str, scope: Value| {
        let mut data = json!({
            "workspace_id": device.workspace,
            "label": "Guest",
            "type": "text",
            "config": "{}",
            "sort_order": 0,
            "created_at": "2026-11-11T10:00:00.000Z",
            "updated_at": "2026-11-11T10:00:00.000Z",
        });
        data.as_object_mut()
            .unwrap()
            .extend(scope.as_object().unwrap().clone());
        put(op_id, "task_fields", id, data)
    };
    let (of_missing_project, of_missing_client, of_project, of_client) = (
        new_id("field"),
        new_id("field"),
        new_id("field"),
        new_id("field"),
    );

    let results = h
        .upload_ok(
            &device,
            json!([
                field(
                    1,
                    &of_missing_project,
                    json!({ "project_id": new_id("gone") })
                ),
                field(
                    2,
                    &of_missing_client,
                    json!({ "client_id": new_id("gone") })
                ),
                client_put(3, &client, &device.workspace),
                project_put(4, &project, &device.workspace, Some(&client)),
                field(5, &of_project, json!({ "project_id": project })),
                field(6, &of_client, json!({ "client_id": client })),
            ]),
        )
        .await;

    assert_eq!(results[0], missing_parent());
    assert_eq!(results[1], missing_parent());
    assert_eq!(statuses(&results[2..]), ["applied"; 4]);
    let kept = h.row("task_fields", &of_project).await.expect("kept");
    assert_eq!(kept["project_id"], json!(project));
    let kept = h.row("task_fields", &of_client).await.expect("kept");
    assert_eq!(kept["client_id"], json!(client));

    // A field never belongs to a client and a project at once: not by a PUT,
    // and not by a PATCH that gives a client's field a project too.
    let of_both = new_id("field");
    let results = h
        .upload_ok(
            &device,
            json!([
                field(
                    7,
                    &of_both,
                    json!({ "client_id": client, "project_id": project })
                ),
                patch(
                    8,
                    "task_fields",
                    &of_client,
                    json!({ "project_id": project })
                ),
                patch(
                    9,
                    "task_fields",
                    &of_project,
                    json!({ "project_id": new_id("gone") })
                ),
            ]),
        )
        .await;
    assert_eq!(results[0]["status"], json!("rejected"));
    assert_eq!(results[0]["code"], json!(400));
    assert_eq!(results[1]["status"], json!("rejected"));
    assert_eq!(results[1]["code"], json!(400));
    assert_eq!(results[2], missing_parent());
    assert!(h.row("task_fields", &of_both).await.is_none());
    let unchanged = h.row("task_fields", &of_client).await.expect("kept");
    assert_eq!(unchanged["project_id"], Value::Null);
}

#[tokio::test]
async fn a_note_with_a_missing_workspace_client_or_project_is_409() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("orphan-note"), "desktop");
    let (no_client, no_project, no_workspace, fine) = (
        new_id("note"),
        new_id("note"),
        new_id("note"),
        new_id("note"),
    );

    let results = h
        .upload_ok(
            &device,
            json!([
                note_put(
                    1,
                    &no_client,
                    &device.workspace,
                    Some(&new_id("never")),
                    None
                ),
                note_put(
                    2,
                    &no_project,
                    &device.workspace,
                    None,
                    Some(&new_id("never"))
                ),
                note_put(3, &no_workspace, &new_id("never"), None, None),
                note_put(4, &fine, &device.workspace, None, Some(&device.project)),
            ]),
        )
        .await;

    assert_eq!(
        results,
        vec![
            missing_parent(),
            missing_parent(),
            missing_parent(),
            applied()
        ]
    );
    for id in [&no_client, &no_project, &no_workspace] {
        assert!(h.row("notes", id).await.is_none());
    }
    assert!(h.row("notes", &fine).await.is_some());
}

#[tokio::test]
async fn a_note_cannot_name_another_users_client() {
    let h = Harness::start().await;
    let alice = h.device(&unique_user_id("note-alice"), "desktop");
    let mallory = h.device(&unique_user_id("note-mallory"), "desktop");
    let client = new_id("client");
    h.upload_ok(&alice, json!([client_put(1, &client, &alice.workspace)]))
        .await;
    let note = new_id("note");

    let results = h
        .upload_ok(
            &mallory,
            json!([note_put(1, &note, &mallory.workspace, Some(&client), None)]),
        )
        .await;

    assert_eq!(results, vec![missing_parent()]);
    assert!(h.row("notes", &note).await.is_none());
}

#[tokio::test]
async fn a_note_belongs_to_one_client_or_one_project() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("note-one-place"), "desktop");
    let (client, project, note, both) = (
        new_id("client"),
        new_id("project"),
        new_id("note"),
        new_id("note"),
    );
    h.upload_ok(
        &device,
        json!([
            client_put(1, &client, &device.workspace),
            project_put(2, &project, &device.workspace, None),
            note_put(3, &note, &device.workspace, Some(&client), None),
        ]),
    )
    .await;

    let results = h
        .upload_ok(
            &device,
            json!([
                note_put(4, &both, &device.workspace, Some(&client), Some(&project)),
                patch(5, "notes", &note, json!({ "project_id": project })),
            ]),
        )
        .await;

    for result in &results {
        assert_eq!(result["status"], json!("rejected"), "{results:?}");
        assert_eq!(result["code"], json!(400), "{results:?}");
    }
    assert!(h.row("notes", &both).await.is_none());
    let unchanged = h.row("notes", &note).await.expect("kept");
    assert_eq!(unchanged["client_id"], json!(client));
    assert_eq!(unchanged["project_id"], Value::Null);

    // Moving it from the client to the project in one PATCH is fine.
    let results = h
        .upload_ok(
            &device,
            json!([patch(
                6,
                "notes",
                &note,
                json!({ "client_id": null, "project_id": project })
            )]),
        )
        .await;
    assert_eq!(results, vec![applied()]);
    let moved = h.row("notes", &note).await.expect("kept");
    assert_eq!(moved["client_id"], Value::Null);
    assert_eq!(moved["project_id"], json!(project));
}
