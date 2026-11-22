//! `mcp::writes::Writer`: the AI's writes go through `apply_op` as the
//! assistant pseudo-device, with op ids 1, 2, 3….

mod common;

use common::upload::{new_id, Harness};
use common::{free, run_under_account_lock, set_capabilities, unique_user_id};
use serde_json::json;
use sync_api::capabilities::Capabilities;
use sync_api::ops::channel::Channel;
use sync_api::ops::error::OpError;
use sync_api::ops::writes::Writer;
use sync_api::ops::ASSISTANT_DEVICE_ID;

#[tokio::test]
async fn writes_are_logged_as_the_assistant_with_op_ids_in_order() {
    let h = Harness::start().await;
    let user = unique_user_id("mcp-writer");
    let device = h.device(&user, "desk");
    h.seed_fixture_parents(&device).await;
    let columns = sync_api::schema::load(&h.pool).await.unwrap();
    let unlimited = Capabilities::unlimited();
    let client = new_id("client");
    let t = "2026-10-01T08:00:00.000Z";

    let mut tx = h.pool.begin().await.unwrap();
    let mut writer = Writer::open(&mut tx, &user, Channel::Assistant, &columns, &unlimited)
        .await
        .unwrap();
    writer
        .put(
            &mut tx,
            "clients",
            &client,
            json!({"workspace_id": device.workspace,
             "name": "Acme", "color": "#000", "created_at": t, "updated_at": t}),
        )
        .await
        .unwrap();
    writer
        .patch(
            &mut tx,
            "clients",
            &client,
            json!({"name": "Acme Ltd", "updated_at": t}),
        )
        .await
        .unwrap();
    tx.commit().await.unwrap();

    assert_eq!(h.row("clients", &client).await.unwrap()["name"], "Acme Ltd");
    let log = h.log("clients", &client).await;
    assert_eq!(log.len(), 2);
    for (entry, op_id) in log.iter().zip([1, 2]) {
        assert_eq!(entry["device_id"], ASSISTANT_DEVICE_ID);
        assert_eq!(entry["op_id"], op_id);
        let client_id = entry["client_id"].as_str().unwrap();
        assert!(client_id.starts_with("ai-assistant:"), "{client_id}");
    }
    assert_eq!(log[0]["client_id"], log[1]["client_id"]);
}

#[tokio::test]
async fn a_refused_op_becomes_a_sentence() {
    let h = Harness::start().await;
    let user = unique_user_id("mcp-writer");
    let columns = sync_api::schema::load(&h.pool).await.unwrap();
    let unlimited = Capabilities::unlimited();
    let t = "2026-10-01T08:00:00.000Z";

    let mut tx = h.pool.begin().await.unwrap();
    let mut writer = Writer::open(&mut tx, &user, Channel::Assistant, &columns, &unlimited)
        .await
        .unwrap();
    let err = writer
        .put(
            &mut tx,
            "tasks",
            &new_id("task"),
            json!({"project_id": new_id("project"),
             "title": "Orphan", "created_at": t, "updated_at": t}),
        )
        .await
        .unwrap_err();

    match err {
        OpError::Refused(sentence) => {
            assert!(
                sentence.starts_with("The change was not saved: "),
                "{sentence}"
            );
            assert!(sentence.ends_with('.'), "{sentence}");
        }
        other => panic!("expected a refusal, got {other:?}"),
    }
}

#[tokio::test]
async fn an_assistant_write_over_the_limit_is_refused_as_a_paid_plan() {
    let h = Harness::start().await;
    let user = unique_user_id("mcp-writer");
    let device = h.device(&user, "desk");
    h.seed_fixture_parents(&device).await;
    set_capabilities(&h.pool, &user, free()).await;
    // Newer than the fixture project, so read-only on a Free account.
    let project = new_id("project");
    sqlx::query(
        "INSERT INTO projects (id, workspace_id, name, color, created_at, updated_at, user_id)          VALUES ($1, $2, 'Second', '#000', '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', $3)",
    )
    .bind(&project)
    .bind(&device.workspace)
    .bind(&user)
    .execute(&h.pool)
    .await
    .unwrap();
    let columns = sync_api::schema::load(&h.pool).await.unwrap();
    let unlimited = Capabilities::unlimited();
    let t = "2026-10-01T08:00:00.000Z";

    let mut tx = h.pool.begin().await.unwrap();
    let mut writer = Writer::open(&mut tx, &user, Channel::Assistant, &columns, &unlimited)
        .await
        .unwrap();
    let err = writer
        .put(
            &mut tx,
            "tasks",
            &new_id("task"),
            json!({"project_id": project, "title": "Over", "created_at": t, "updated_at": t}),
        )
        .await
        .unwrap_err();

    match err {
        OpError::PaidPlan(sentence) => {
            assert_eq!(sentence, "The change was not saved: needs a paid plan.")
        }
        other => panic!("expected a paid-plan refusal, got {other:?}"),
    }
}

#[tokio::test]
async fn a_limited_writer_takes_the_account_lock_before_its_first_write() {
    let h = Harness::start().await;
    let user = unique_user_id("mcp-writer");
    let device = h.device(&user, "desk");
    h.seed_fixture_parents(&device).await;
    set_capabilities(&h.pool, &user, free()).await;
    let columns = sync_api::schema::load(&h.pool).await.unwrap();
    let unlimited = Capabilities::unlimited();
    let t = "2026-10-01T08:00:00.000Z";
    // A rename counts nothing, so only the upfront lock can make it wait.
    let rename = async {
        let mut tx = h.pool.begin().await.unwrap();
        let mut writer = Writer::open(&mut tx, &user, Channel::Assistant, &columns, &unlimited)
            .await
            .unwrap();
        writer
            .patch(
                &mut tx,
                "tasks",
                &device.task,
                json!({"title": "Renamed", "updated_at": t}),
            )
            .await
            .unwrap();
        tx.commit().await.unwrap();
    };

    let (waited, ()) = run_under_account_lock(&h.pool, &user, rename).await;

    assert!(waited, "the writer did not wait for the account lock");
    assert_eq!(
        h.row("tasks", &device.task).await.unwrap()["title"],
        "Renamed"
    );
}
