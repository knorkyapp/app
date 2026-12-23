//! Timers that end with the session that started them: kept every few minutes,
//! ended by the server after ten minutes of silence at the moment they were
//! last kept. Each test ends only its own user's (`end_silent_of`).

mod common;

use chrono::{DateTime, Duration, Utc};
use common::banker::{entry, fixed_now, iso, mcp_start, set_banked};
use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::running_entry_put;
use serde_json::{json, Value};
use sync_api::capabilities::Capabilities;
use sync_api::ops::banker::bank_user;
use sync_api::ops::channel::Channel;
use sync_api::ops::leases::{end_silent_of, keep, KeepTimers};
use sync_api::schema;

async fn keep_at(h: &McpHarness, user: &str, task: &str, at: DateTime<Utc>) -> Value {
    let columns = schema::load(&h.inner.pool).await.expect("the columns");
    let args = KeepTimers {
        task_ids: vec![task.to_string()],
    };
    keep(
        &h.inner.pool,
        &columns,
        &Capabilities::unlimited(),
        user,
        Channel::Assistant,
        &args,
        || at,
    )
    .await
    .expect("keeping the timer")
}

/// Banks and ends what is silent, as the banker's loop does at `at`.
async fn beat_at(h: &McpHarness, user: &str, at: DateTime<Utc>) {
    let columns = schema::load(&h.inner.pool).await.expect("the columns");
    let default = Capabilities::unlimited();
    let pool = &h.inner.pool;
    bank_user(pool, &columns, &default, user, Channel::Assistant, at)
        .await
        .expect("banking");
    end_silent_of(pool, &columns, &default, user, Channel::Assistant, at)
        .await
        .expect("ending the silent timers");
}

#[tokio::test]
async fn a_silent_timer_ends_where_it_was_last_kept() {
    let h = McpHarness::start().await;
    let user = unique_user_id("lease");
    let c = seed_catalog(&h, &user).await;
    let id = mcp_start(&h, &user, &c.open).await;
    let start = fixed_now();
    set_banked(&h, &id, 0, &iso(start)).await;

    let kept = start + Duration::minutes(3);
    assert_eq!(
        keep_at(&h, &user, &c.open, kept).await["kept"],
        json!([c.open])
    );
    beat_at(&h, &user, kept + Duration::minutes(9)).await;
    let row = entry(&h, &id).await;
    assert_eq!(row["end_time"], Value::Null, "nine minutes are not enough");
    assert_eq!(row["duration_ms"], 12 * 60_000, "it was banked meanwhile");

    beat_at(&h, &user, kept + Duration::minutes(11)).await;
    let row = entry(&h, &id).await;
    assert_eq!(row["end_time"], json!(iso(kept)));
    assert_eq!(
        row["duration_ms"],
        3 * 60_000,
        "nothing after the last sign"
    );
    assert_eq!(row["owner_device_id"], Value::Null);
    assert_eq!(row["heartbeat_at"], Value::Null);
}

#[tokio::test]
async fn a_timer_kept_again_runs_on() {
    let h = McpHarness::start().await;
    let user = unique_user_id("lease-again");
    let c = seed_catalog(&h, &user).await;
    let id = mcp_start(&h, &user, &c.open).await;
    let start = fixed_now();
    set_banked(&h, &id, 0, &iso(start)).await;

    keep_at(&h, &user, &c.open, start).await;
    keep_at(&h, &user, &c.open, start + Duration::minutes(8)).await;
    beat_at(&h, &user, start + Duration::minutes(15)).await;
    assert_eq!(entry(&h, &id).await["end_time"], Value::Null);
}

#[tokio::test]
async fn a_timer_started_again_no_longer_waits_for_the_first_starter() {
    let h = McpHarness::start().await;
    let user = unique_user_id("lease-restart");
    let c = seed_catalog(&h, &user).await;
    let id = mcp_start(&h, &user, &c.open).await;
    let start = fixed_now();
    set_banked(&h, &id, 0, &iso(start)).await;
    keep_at(&h, &user, &c.open, start).await;

    // the first session is gone; "start it" finds the timer still running
    assert_eq!(mcp_start(&h, &user, &c.open).await, id);
    beat_at(&h, &user, start + Duration::minutes(30)).await;
    assert_eq!(entry(&h, &id).await["end_time"], Value::Null);
}

#[tokio::test]
async fn a_timer_nobody_kept_and_an_apps_own_run_on() {
    let h = McpHarness::start().await;
    let user = unique_user_id("lease-none");
    let c = seed_catalog(&h, &user).await;
    let id = mcp_start(&h, &user, &c.open).await;
    let start = fixed_now();
    set_banked(&h, &id, 0, &iso(start)).await;
    beat_at(&h, &user, start + Duration::hours(5)).await;
    assert_eq!(entry(&h, &id).await["end_time"], Value::Null);

    // an app's timer is not an add-on's to keep, and so never its to end
    let other = unique_user_id("lease-app");
    let c = seed_catalog(&h, &other).await;
    let app = common::upload::new_id("entry");
    h.inner
        .upload_ok(
            &c.device,
            json!([running_entry_put(&c.device, 1, &app, &c.device.device_id)]),
        )
        .await;
    let task = entry(&h, &app).await["task_id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(keep_at(&h, &other, &task, start).await["kept"], json!([]));
    beat_at(&h, &other, start + Duration::hours(5)).await;
    assert_eq!(entry(&h, &app).await["end_time"], Value::Null);
}

#[tokio::test]
async fn the_tool_keeps_only_the_callers_timers() {
    let h = McpHarness::start().await;
    let (user, stranger) = (unique_user_id("lease-mcp"), unique_user_id("lease-other"));
    let c = seed_catalog(&h, &user).await;
    mcp_start(&h, &user, &c.open).await;

    let args = json!({"task_ids": [c.open, "nothing"]});
    let kept = h.call(&h.token(&user), "keep_timers", args.clone()).await;
    assert!(!kept.is_error, "{}", kept.text);
    assert_eq!(kept.json, json!({"kept": [c.open]}));

    let theirs = h.call(&h.token(&stranger), "keep_timers", args).await;
    assert_eq!(theirs.json, json!({"kept": []}));
    let none = h
        .call(&h.token(&user), "keep_timers", json!({"task_ids": []}))
        .await;
    assert!(none.is_error);
}
