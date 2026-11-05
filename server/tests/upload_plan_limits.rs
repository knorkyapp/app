//! `POST /sync/upload` on an account with limits: a row that comes alive
//! past a limit is `402 "needs a paid plan"`, and so is a change to a row
//! outside the editable set (`capabilities::editable`). Tidying up a
//! read-only row, and stopping its running timer, still apply.
//!
//! The harness's fixture workspace and client-less project date from
//! 2026-01-01, so they are the oldest: the one editable workspace and
//! project of a Free account. Rows seeded here are newer.

mod common;

use common::tree::{
    client_put, entry_put, project_put, soft_delete, task_put, workspace_put, DELETED_AT,
};
use common::upload::{applied, delete, new_id, patch, put, with_metadata, Device, Harness};
use common::{free, run_under_account_lock, set_capabilities, unique_user_id};
use serde_json::{json, Value};

const LATER: &str = "2026-10-01T08:00:00.000Z";

fn paid() -> Value {
    json!({ "code": 402, "reason": "needs a paid plan", "status": "rejected" })
}

/// A device of a new Free account, its fixture parents in place.
async fn free_device(h: &Harness, label: &str) -> Device {
    let device = h.device(&unique_user_id(label), "desk");
    set_capabilities(&h.pool, &device.user_id, free()).await;
    h.seed_fixture_parents(&device).await;
    device
}

/// A client in the fixture workspace, written straight into the table.
async fn seed_client(
    h: &Harness,
    device: &Device,
    created_at: &str,
    deleted_at: Option<&str>,
) -> String {
    seed_client_in(h, device, &device.workspace, created_at, deleted_at).await
}

/// A client in `workspace`, written straight into the table.
async fn seed_client_in(
    h: &Harness,
    device: &Device,
    workspace: &str,
    created_at: &str,
    deleted_at: Option<&str>,
) -> String {
    let id = new_id("client");
    sqlx::query(
        "INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at, deleted_at, user_id) \
         VALUES ($1, $2, 'Seeded', '#000', $3, $3, $4, $5)",
    )
    .bind(&id)
    .bind(workspace)
    .bind(created_at)
    .bind(deleted_at)
    .bind(&device.user_id)
    .execute(&h.pool)
    .await
    .expect("seeding a client");
    id
}

/// A second workspace, newer than the fixture one and so read-only on a
/// Free account, written straight into the table.
async fn seed_newer_workspace(h: &Harness, device: &Device) -> String {
    let id = new_id("workspace");
    sqlx::query(
        "INSERT INTO workspaces (id, name, color, created_at, updated_at, user_id) \
         VALUES ($1, 'Seeded', '#000', '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', $2)",
    )
    .bind(&id)
    .bind(&device.user_id)
    .execute(&h.pool)
    .await
    .expect("seeding a workspace");
    id
}

/// A restore: the one change that may lift a soft-delete.
fn restore(op_id: i64, table: &str, id: &str) -> Value {
    with_metadata(
        patch(
            op_id,
            table,
            id,
            json!({ "deleted_at": null, "updated_at": LATER }),
        ),
        "restore",
    )
}

/// A client-less project in the fixture workspace, newer than the fixture
/// project and so read-only on a Free account, with one task in it.
async fn seed_read_only_task(h: &Harness, device: &Device) -> (String, String) {
    let (project, task) = (new_id("project"), new_id("task"));
    sqlx::query(
        "INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at, user_id) \
         VALUES ($1, $2, 'Seeded', '#000', '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', $3)",
    )
    .bind(&project)
    .bind(&device.workspace)
    .bind(&device.user_id)
    .execute(&h.pool)
    .await
    .expect("seeding a project");
    sqlx::query(
        "INSERT INTO tasks (id, project_id, title, created_at, updated_at, user_id) \
         VALUES ($1, $2, 'Seeded', '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', $3)",
    )
    .bind(&task)
    .bind(&project)
    .bind(&device.user_id)
    .execute(&h.pool)
    .await
    .expect("seeding a task");
    (project, task)
}

/// A PUT of a client as it is stored, with its own `created_at`.
fn client_as_stored(op_id: i64, id: &str, workspace: &str, created_at: &str) -> Value {
    put(
        op_id,
        "clients",
        id,
        json!({
            "workspace_id": workspace, "name": "Seeded", "color": "#000",
            "created_at": created_at, "updated_at": created_at, "deleted_at": null
        }),
    )
}

fn rename(op_id: i64, table: &str, id: &str) -> Value {
    let column = if table == "tasks" { "title" } else { "name" };
    patch(
        op_id,
        table,
        id,
        json!({ column: "Renamed", "updated_at": LATER }),
    )
}

#[tokio::test]
async fn an_unlimited_account_is_never_refused() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("unlimited"), "desk");
    let (w1, w2) = (new_id("workspace"), new_id("workspace"));
    let (c1, c2) = (new_id("client"), new_id("client"));
    let (p1, p2) = (new_id("project"), new_id("project"));

    let results = h
        .upload_ok(
            &device,
            json!([
                workspace_put(1, &w1),
                workspace_put(2, &w2),
                client_put(3, &c1, &device.workspace),
                client_put(4, &c2, &w1),
                project_put(5, &p1, &device.workspace, Some(&c1)),
                project_put(6, &p2, &w2, None),
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(); 6]);
}

#[tokio::test]
async fn a_free_account_gets_one_of_each() {
    let h = Harness::start().await;
    let device = free_device(&h, "free").await;
    let (c1, c2) = (new_id("client"), new_id("client"));
    let (w2, p2) = (new_id("workspace"), new_id("project"));

    let results = h
        .upload_ok(
            &device,
            json!([
                client_put(1, &c1, &device.workspace),
                client_put(2, &c2, &device.workspace),
                workspace_put(3, &w2),
                project_put(4, &p2, &device.workspace, Some(&c1)),
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), paid(), paid(), paid()]);
    assert!(h.row("clients", &c1).await.is_some());
    for (table, id) in [("clients", &c2), ("workspaces", &w2), ("projects", &p2)] {
        assert!(h.row(table, id).await.is_none(), "{table} {id} was stored");
        assert_eq!(h.log(table, id).await[0]["status"], "rejected", "{table}");
    }
}

#[tokio::test]
async fn the_default_project_never_counts() {
    let h = Harness::start().await;
    let device = free_device(&h, "default-project").await;
    let client = new_id("client");
    let default_project = format!("{client}:no-project");
    let task = new_id("task");

    let results = h
        .upload_ok(
            &device,
            json!([
                client_put(1, &client, &device.workspace),
                project_put(2, &default_project, &device.workspace, Some(&client)),
                task_put(3, &task, &default_project),
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(); 3]);
}

#[tokio::test]
async fn archived_rows_still_count() {
    let h = Harness::start().await;
    let device = free_device(&h, "archived").await;
    let (c1, c2) = (new_id("client"), new_id("client"));

    let results = h
        .upload_ok(
            &device,
            json!([
                client_put(1, &c1, &device.workspace),
                patch(
                    2,
                    "clients",
                    &c1,
                    json!({ "archived": 1, "updated_at": LATER })
                ),
                client_put(3, &c2, &device.workspace),
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), applied(), paid()]);
}

#[tokio::test]
async fn undeleting_counts_as_creating() {
    let h = Harness::start().await;
    let device = free_device(&h, "undelete").await;
    let a = seed_client(&h, &device, "2026-02-01T00:00:00.000Z", None).await;
    let b = seed_client(
        &h,
        &device,
        "2026-03-01T00:00:00.000Z",
        Some("2026-04-01T00:00:00.000Z"),
    )
    .await;

    let results = h
        .upload_ok(&device, json!([restore(1, "clients", &b)]))
        .await;
    assert_eq!(results, vec![paid()]);
    assert_eq!(
        h.row("clients", &b).await.unwrap()["deleted_at"],
        "2026-04-01T00:00:00.000Z"
    );

    let results = h
        .upload_ok(
            &device,
            json!([soft_delete(2, "clients", &a), restore(3, "clients", &b)]),
        )
        .await;
    assert_eq!(results, vec![applied(), applied()]);
    assert_eq!(
        h.row("clients", &b).await.unwrap()["deleted_at"],
        Value::Null
    );
}

#[tokio::test]
async fn a_put_of_an_existing_read_only_row_is_refused() {
    let h = Harness::start().await;
    let device = free_device(&h, "put-existing").await;
    let old = seed_client(&h, &device, "2026-02-01T00:00:00.000Z", None).await;
    let new = seed_client(&h, &device, "2026-03-01T00:00:00.000Z", None).await;

    let results = h
        .upload_ok(
            &device,
            json!([
                client_as_stored(1, &old, &device.workspace, "2026-02-01T00:00:00.000Z"),
                client_as_stored(2, &new, &device.workspace, "2026-03-01T00:00:00.000Z"),
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), paid()]);
}

#[tokio::test]
async fn read_only_rows_can_be_tidied_up() {
    let h = Harness::start().await;
    let device = free_device(&h, "tidy").await;
    seed_client(&h, &device, "2026-02-01T00:00:00.000Z", None).await;
    let read_only = seed_client(&h, &device, "2026-03-01T00:00:00.000Z", None).await;

    let results = h
        .upload_ok(
            &device,
            json!([
                rename(1, "clients", &read_only),
                patch(
                    2,
                    "clients",
                    &read_only,
                    json!({ "archived": 1, "updated_at": LATER })
                ),
                soft_delete(3, "clients", &read_only),
                delete(4, "clients", &read_only),
            ]),
        )
        .await;

    assert_eq!(results, vec![paid(), applied(), applied(), applied()]);
    assert!(h.row("clients", &read_only).await.is_none());
}

/// It only changes what the app's day total shows, so a downgraded account can
/// still leave a workspace out of it, though the workspace itself is read-only.
#[tokio::test]
async fn a_read_only_workspace_can_still_leave_the_daily_total() {
    let h = Harness::start().await;
    let device = free_device(&h, "daily-total").await;
    let read_only = seed_newer_workspace(&h, &device).await;

    let results = h
        .upload_ok(
            &device,
            json!([
                rename(1, "workspaces", &read_only),
                patch(
                    2,
                    "workspaces",
                    &read_only,
                    json!({ "not_in_daily_total": 1, "updated_at": LATER })
                ),
            ]),
        )
        .await;

    assert_eq!(results, vec![paid(), applied()]);
    assert_eq!(
        h.row("workspaces", &read_only).await.unwrap()["not_in_daily_total"],
        1
    );
}

#[tokio::test]
async fn deleting_the_editable_client_frees_the_next_oldest_in_the_same_batch() {
    let h = Harness::start().await;
    let device = free_device(&h, "frees").await;
    let old = seed_client(&h, &device, "2026-02-01T00:00:00.000Z", None).await;
    let new = seed_client(&h, &device, "2026-03-01T00:00:00.000Z", None).await;

    let results = h
        .upload_ok(
            &device,
            json!([soft_delete(1, "clients", &old), rename(2, "clients", &new)]),
        )
        .await;

    assert_eq!(results, vec![applied(), applied()]);
    assert_eq!(h.row("clients", &new).await.unwrap()["name"], "Renamed");
}

/// A running time entry on `task`, owned by `device`, written straight into
/// the table.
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
async fn a_running_timer_can_be_stopped_but_not_restarted() {
    let h = Harness::start().await;
    let device = free_device(&h, "timer").await;
    let (_, task) = seed_read_only_task(&h, &device).await;
    let entry = seed_running_entry(&h, &device, &task).await;

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(
                    1,
                    "time_entries",
                    &entry,
                    json!({
                        "duration_ms": 60000, "heartbeat_at": "2026-10-01T07:01:00.000Z",
                        "updated_at": "2026-10-01T07:01:00.000Z"
                    })
                ),
                patch(
                    2,
                    "time_entries",
                    &entry,
                    json!({
                        "end_time": LATER, "duration_ms": 3600000, "updated_at": LATER
                    })
                ),
                entry_put(3, &new_id("entry"), &task),
                entry_put(4, &new_id("entry"), &device.task),
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), applied(), paid(), applied()]);
    assert_eq!(
        h.row("time_entries", &entry).await.unwrap()["end_time"],
        LATER
    );
}

#[tokio::test]
async fn a_running_timer_can_be_stopped_with_a_note_but_a_stopped_one_keeps_its_note() {
    let h = Harness::start().await;
    let device = free_device(&h, "timer-note").await;
    let (_, task) = seed_read_only_task(&h, &device).await;
    let entry = seed_running_entry(&h, &device, &task).await;
    let stop_with_note = |op_id, note: &str| {
        patch(
            op_id,
            "time_entries",
            &entry,
            json!({
                "end_time": LATER, "duration_ms": 3600000, "owner_device_id": null,
                "heartbeat_at": null, "note": note, "updated_at": LATER
            }),
        )
    };

    let results = h
        .upload_ok(
            &device,
            json!([stop_with_note(1, "done"), stop_with_note(2, "again")]),
        )
        .await;

    assert_eq!(results, vec![applied(), paid()]);
    let row = h.row("time_entries", &entry).await.unwrap();
    assert_eq!(row["end_time"], LATER, "{row}");
    assert_eq!(row["note"], "done", "{row}");
}

#[tokio::test]
async fn a_new_row_stored_deleted_under_a_read_only_task_applies() {
    let h = Harness::start().await;
    let device = free_device(&h, "new-deleted").await;
    let (_, task) = seed_read_only_task(&h, &device).await;
    let entry = new_id("entry");
    let mut created_and_deleted = entry_put(1, &entry, &task);
    created_and_deleted["data"]["deleted_at"] = json!(DELETED_AT);

    let results = h
        .upload_ok(
            &device,
            json!([created_and_deleted, entry_put(2, &new_id("entry"), &task)]),
        )
        .await;

    assert_eq!(results, vec![applied(), paid()]);
    let row = h.row("time_entries", &entry).await.unwrap();
    assert_eq!(row["deleted_at"], DELETED_AT, "{row}");
}

#[tokio::test]
async fn moving_a_task_across_the_line_is_refused_both_ways() {
    let h = Harness::start().await;
    let device = free_device(&h, "move").await;
    let (read_only_project, read_only_task) = seed_read_only_task(&h, &device).await;

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(
                    1,
                    "tasks",
                    &read_only_task,
                    json!({
                        "project_id": device.project, "updated_at": LATER
                    })
                ),
                patch(
                    2,
                    "tasks",
                    &device.task,
                    json!({
                        "project_id": read_only_project, "updated_at": LATER
                    })
                ),
            ]),
        )
        .await;

    assert_eq!(results, vec![paid(), paid()]);
    assert_eq!(
        h.row("tasks", &read_only_task).await.unwrap()["project_id"],
        read_only_project.as_str()
    );
    assert_eq!(
        h.row("tasks", &device.task).await.unwrap()["project_id"],
        device.project.as_str()
    );
}

#[tokio::test]
async fn a_task_cap_refuses_new_tasks_only() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("task-cap"), "desk");
    set_capabilities(
        &h.pool,
        &device.user_id,
        json!({
            "version": 1, "label": null,
            "limits": {"workspaces": null, "clients": null, "projects": null, "tasks": 1},
            "features": []
        }),
    )
    .await;

    let results = h
        .upload_ok(
            &device,
            json!([
                task_put(1, &new_id("task"), &device.project),
                rename(2, "tasks", &device.task),
            ]),
        )
        .await;

    assert_eq!(results, vec![paid(), applied()]);
}

#[tokio::test]
async fn a_goal_follows_its_client() {
    let h = Harness::start().await;
    let device = free_device(&h, "goal").await;
    let old = seed_client(&h, &device, "2026-02-01T00:00:00.000Z", None).await;
    let new = seed_client(&h, &device, "2026-03-01T00:00:00.000Z", None).await;
    let goal = |op_id, client: &str| {
        put(
            op_id,
            "client_goals",
            &new_id("goal"),
            json!({ "client_id": client, "minutes": 600, "created_at": LATER, "updated_at": LATER }),
        )
    };

    let results = h
        .upload_ok(&device, json!([goal(1, &old), goal(2, &new)]))
        .await;

    assert_eq!(results, vec![applied(), paid()]);
}

#[tokio::test]
async fn tags_and_working_days_are_not_limited() {
    let h = Harness::start().await;
    let device = free_device(&h, "tags").await;

    let results = h
        .upload_ok(
            &device,
            json!([
                put(
                    1,
                    "tags",
                    &new_id("tag"),
                    json!({
                        "workspace_id": device.workspace, "name": "Second", "color": "#000",
                        "created_at": LATER, "updated_at": LATER
                    })
                ),
                put(
                    2,
                    "working_days",
                    &new_id("day"),
                    json!({
                        "day": "2026-10-01", "working": 0, "created_at": LATER, "updated_at": LATER
                    })
                ),
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), applied()]);
}

#[tokio::test]
async fn a_write_under_a_deleted_ancestor_is_stored_deleted() {
    let h = Harness::start().await;
    let device = free_device(&h, "deleted-ancestor").await;
    let results = h
        .upload_ok(
            &device,
            json!([soft_delete(1, "projects", &device.project)]),
        )
        .await;
    assert_eq!(results, vec![applied()]);
    let entry = new_id("entry");

    // As from a device that was offline while the project was deleted.
    let results = h
        .upload_ok(
            &device,
            json!([
                patch(
                    2,
                    "tasks",
                    &device.task,
                    json!({ "notes": "late", "updated_at": LATER })
                ),
                entry_put(3, &entry, &device.task),
            ]),
        )
        .await;

    assert_eq!(results, vec![applied(), applied()]);
    let task = h.row("tasks", &device.task).await.unwrap();
    assert_eq!(task["notes"], "late");
    assert_ne!(task["deleted_at"], Value::Null, "{task}");
    let entry = h.row("time_entries", &entry).await.unwrap();
    assert_ne!(entry["deleted_at"], Value::Null, "{entry}");
}

#[tokio::test]
async fn deleting_and_editing_an_entry_under_a_read_only_project_is_refused() {
    let h = Harness::start().await;
    let device = free_device(&h, "delete-and-edit").await;
    let (_, task) = seed_read_only_task(&h, &device).await;
    let entry = new_id("entry");
    sqlx::query(
        "INSERT INTO time_entries (id, task_id, start_time, end_time, duration_ms, created_at, updated_at, user_id) \
         VALUES ($1, $2, '2026-10-01T07:00:00.000Z', '2026-10-01T08:00:00.000Z', 3600000, \
                 '2026-10-01T07:00:00.000Z', '2026-10-01T08:00:00.000Z', $3)",
    )
    .bind(&entry)
    .bind(&task)
    .bind(&device.user_id)
    .execute(&h.pool)
    .await
    .expect("seeding a stopped entry");

    let results = h
        .upload_ok(
            &device,
            json!([patch(
                1,
                "time_entries",
                &entry,
                json!({
                    "deleted_at": DELETED_AT, "start_time": "2026-10-01T06:00:00.000Z",
                    "end_time": "2026-10-01T12:00:00.000Z", "updated_at": LATER
                })
            )]),
        )
        .await;

    assert_eq!(results, vec![paid()]);
    let row = h.row("time_entries", &entry).await.unwrap();
    assert_eq!(row["deleted_at"], Value::Null, "{row}");
    assert_eq!(row["start_time"], "2026-10-01T07:00:00.000Z", "{row}");
}

#[tokio::test]
async fn the_age_of_a_limited_row_cannot_be_rewritten() {
    let h = Harness::start().await;
    let device = free_device(&h, "created-at").await;
    let old = seed_client(&h, &device, "2026-02-01T00:00:00.000Z", None).await;
    let new = seed_client(&h, &device, "2026-03-01T00:00:00.000Z", None).await;

    let results = h
        .upload_ok(
            &device,
            json!([
                patch(
                    1,
                    "clients",
                    &old,
                    json!({
                        "created_at": "2099-01-01T00:00:00.000Z", "updated_at": LATER
                    })
                ),
                // The same instant, written with another offset.
                client_as_stored(2, &old, &device.workspace, "2026-02-01T01:00:00.000+01:00"),
                rename(3, "clients", &new),
            ]),
        )
        .await;

    assert_eq!(results, vec![paid(), applied(), paid()]);
}

#[tokio::test]
async fn a_restore_into_a_read_only_workspace_is_refused() {
    let h = Harness::start().await;
    let device = free_device(&h, "restore-read-only").await;
    let newer = seed_newer_workspace(&h, &device).await;
    let deleted = seed_client_in(
        &h,
        &device,
        &newer,
        "2026-03-01T00:00:00.000Z",
        Some("2026-04-01T00:00:00.000Z"),
    )
    .await;

    let results = h
        .upload_ok(&device, json!([restore(1, "clients", &deleted)]))
        .await;

    assert_eq!(results, vec![paid()]);
    assert_eq!(
        h.row("clients", &deleted).await.unwrap()["deleted_at"],
        "2026-04-01T00:00:00.000Z"
    );
}

#[tokio::test]
async fn a_restore_under_the_editable_workspace_applies() {
    let h = Harness::start().await;
    let device = free_device(&h, "restore-editable").await;
    seed_newer_workspace(&h, &device).await;
    let deleted = seed_client(
        &h,
        &device,
        "2026-03-01T00:00:00.000Z",
        Some("2026-04-01T00:00:00.000Z"),
    )
    .await;

    let results = h
        .upload_ok(&device, json!([restore(1, "clients", &deleted)]))
        .await;

    assert_eq!(results, vec![applied()]);
    assert_eq!(
        h.row("clients", &deleted).await.unwrap()["deleted_at"],
        Value::Null
    );
}

#[tokio::test]
async fn a_new_client_in_a_read_only_workspace_is_refused_under_the_count() {
    let h = Harness::start().await;
    let device = free_device(&h, "new-in-read-only").await;
    let newer = seed_newer_workspace(&h, &device).await;
    let client = new_id("client");

    // No client yet, so the count allows one; the workspace is read-only.
    let results = h
        .upload_ok(&device, json!([client_put(1, &client, &newer)]))
        .await;

    assert_eq!(results, vec![paid()]);
    assert!(h.row("clients", &client).await.is_none());
}

#[tokio::test]
async fn a_limited_upload_takes_the_account_lock_before_any_row() {
    let h = Harness::start().await;
    let device = free_device(&h, "lock-limited").await;
    // A rename counts nothing, so only the upfront lock can make it wait.
    let ops = json!([rename(1, "tasks", &device.task)]);

    let (waited, (status, body)) =
        run_under_account_lock(&h.pool, &device.user_id, h.upload(&device, ops)).await;

    assert!(waited, "the upload did not wait for the account lock");
    assert_eq!(status, reqwest::StatusCode::OK, "{body}");
    assert_eq!(body["results"], json!([applied()]));
}

#[tokio::test]
async fn an_unlimited_upload_takes_no_account_lock() {
    let h = Harness::start().await;
    let device = h.device(&unique_user_id("lock-unlimited"), "desk");
    h.seed_fixture_parents(&device).await;
    let ops = json!([rename(1, "tasks", &device.task)]);

    let (waited, (status, body)) =
        run_under_account_lock(&h.pool, &device.user_id, h.upload(&device, ops)).await;

    assert!(!waited, "an unlimited upload waited for the account lock");
    assert_eq!(status, reqwest::StatusCode::OK, "{body}");
    assert_eq!(body["results"], json!([applied()]));
}
