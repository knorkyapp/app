//! The banker: every 15 s the API banks the running timers an AI assistant
//! started, at the user's share of 1/N, without logging the beat — and a
//! stop beats a late heartbeat, from the banker or from a device. Each test
//! banks only its own user (`bank_user`); `beat` itself, which banks every
//! user in the shared database, is tested alone in `mcp_banker_beat.rs`.
//! Expected values are computed here from a fixed `now`.

mod common;

use chrono::Duration;
use common::banker::{entry, fixed_now, iso, mcp_start, set_banked};
use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use common::upload::{ignored, patch, running_entry_put};
use serde_json::json;
use sync_api::capabilities::Capabilities;
use sync_api::ops::banker::bank_user;
use sync_api::ops::channel::Channel;
use sync_api::schema::{self, Columns};

/// How long before `now` the assistant's entry was last banked.
const SINCE_LAST_BEAT_S: i64 = 60;

async fn columns(h: &McpHarness) -> Columns {
    schema::load(&h.inner.pool)
        .await
        .expect("loading the synced columns")
}

#[tokio::test]
async fn a_beat_banks_the_assistants_entry_at_its_share() {
    let h = McpHarness::start().await;
    let user = unique_user_id("banker");
    let c = seed_catalog(&h, &user).await;
    let a = mcp_start(&h, &user, &c.open).await;
    let b = common::upload::new_id("entry");
    h.inner
        .upload_ok(
            &c.device,
            json!([running_entry_put(&c.device, 1, &b, &c.device.device_id)]),
        )
        .await;
    let now = fixed_now();
    set_banked(&h, &a, 0, &iso(now - Duration::seconds(SINCE_LAST_BEAT_S))).await;
    let b_before = entry(&h, &b).await;

    bank_user(
        &h.inner.pool,
        &columns(&h).await,
        &Capabilities::unlimited(),
        &user,
        Channel::Assistant,
        now,
    )
    .await
    .expect("banking the user");

    let a_row = entry(&h, &a).await;
    // Two timers run, so the 60 s since the last beat count half.
    assert_eq!(a_row["duration_ms"], 30_000, "{a_row}");
    assert_eq!(a_row["heartbeat_at"], iso(now), "{a_row}");
    assert_eq!(a_row["owner_device_id"], "ai-assistant", "{a_row}");
    assert_eq!(a_row["end_time"], serde_json::Value::Null, "{a_row}");
    assert_eq!(
        entry(&h, &b).await,
        b_before,
        "the device's entry is untouched"
    );
}

#[tokio::test]
async fn a_beat_logs_nothing() {
    let h = McpHarness::start().await;
    let user = unique_user_id("banker");
    let c = seed_catalog(&h, &user).await;
    let a = mcp_start(&h, &user, &c.open).await;
    let now = fixed_now();
    set_banked(&h, &a, 0, &iso(now - Duration::seconds(SINCE_LAST_BEAT_S))).await;
    let logged_before = h.inner.log("time_entries", &a).await.len();

    bank_user(
        &h.inner.pool,
        &columns(&h).await,
        &Capabilities::unlimited(),
        &user,
        Channel::Assistant,
        now,
    )
    .await
    .expect("banking the user");

    let a_row = entry(&h, &a).await;
    assert_eq!(a_row["duration_ms"], 60_000, "the beat did bank: {a_row}");
    assert_eq!(h.inner.log("time_entries", &a).await.len(), logged_before);
}

#[tokio::test]
async fn a_beat_leaves_device_owned_entries_alone() {
    let h = McpHarness::start().await;
    let user = unique_user_id("banker");
    let c = seed_catalog(&h, &user).await;
    mcp_start(&h, &user, &c.open).await;
    let d = common::upload::new_id("entry");
    h.inner
        .upload_ok(
            &c.device,
            json!([running_entry_put(&c.device, 1, &d, &c.device.device_id)]),
        )
        .await;

    bank_user(
        &h.inner.pool,
        &columns(&h).await,
        &Capabilities::unlimited(),
        &user,
        Channel::Assistant,
        fixed_now(),
    )
    .await
    .expect("banking the user");

    let d_row = entry(&h, &d).await;
    // As `running_entry_put` wrote them, a month before.
    assert_eq!(d_row["duration_ms"], 0, "{d_row}");
    assert_eq!(d_row["heartbeat_at"], "2026-09-01T09:00:00.000Z", "{d_row}");
    assert_eq!(d_row["owner_device_id"], c.device.device_id, "{d_row}");
}

#[tokio::test]
async fn a_beat_after_a_stop_changes_nothing() {
    let h = McpHarness::start().await;
    let user = unique_user_id("banker");
    let c = seed_catalog(&h, &user).await;
    let a = mcp_start(&h, &user, &c.open).await;
    let stopped_at = iso(fixed_now());
    h.inner
        .upload_ok(
            &c.device,
            json!([patch(
                1,
                "time_entries",
                &a,
                json!({
                "end_time": stopped_at, "duration_ms": 1234, "owner_device_id": null,
                "heartbeat_at": null, "updated_at": stopped_at})
            )]),
        )
        .await;
    let stopped = entry(&h, &a).await;

    bank_user(
        &h.inner.pool,
        &columns(&h).await,
        &Capabilities::unlimited(),
        &user,
        Channel::Assistant,
        fixed_now() + Duration::seconds(SINCE_LAST_BEAT_S),
    )
    .await
    .expect("banking the user");

    let a_row = entry(&h, &a).await;
    assert_eq!(a_row["duration_ms"], 1234, "{a_row}");
    assert_eq!(a_row["end_time"], stopped_at, "{a_row}");
    assert_eq!(a_row, stopped, "nothing changed");
}

#[tokio::test]
async fn a_late_device_heartbeat_after_an_mcp_stop_is_ignored() {
    let h = McpHarness::start().await;
    let user = unique_user_id("banker");
    let c = seed_catalog(&h, &user).await;
    let a = common::upload::new_id("entry");
    h.inner
        .upload_ok(
            &c.device,
            json!([running_entry_put(&c.device, 1, &a, &c.device.device_id)]),
        )
        .await;
    let answer = h
        .call(
            &h.token(&user),
            "stop_timer",
            json!({"task_id": c.device.task}),
        )
        .await;
    assert!(!answer.is_error, "stop_timer: {}", answer.text);
    let stopped = entry(&h, &a).await;
    assert!(stopped["end_time"].is_string(), "{stopped}");

    let late = iso(fixed_now());
    let results = h
        .inner
        .upload_ok(
            &c.device,
            json!([patch(
                2,
                "time_entries",
                &a,
                json!({
                "duration_ms": 999_999, "heartbeat_at": late, "updated_at": late})
            )]),
        )
        .await;

    assert_eq!(results, vec![ignored("entry already stopped")]);
    assert_eq!(entry(&h, &a).await, stopped, "the MCP's stop stands");
}

#[tokio::test]
async fn a_claimed_entry_is_no_longer_banked() {
    let h = McpHarness::start().await;
    let user = unique_user_id("banker");
    let c = seed_catalog(&h, &user).await;
    let a = mcp_start(&h, &user, &c.open).await;
    let now = fixed_now();
    let claimed_at = iso(now - Duration::seconds(SINCE_LAST_BEAT_S));
    h.inner
        .upload_ok(
            &c.device,
            json!([patch(
                1,
                "time_entries",
                &a,
                json!({
                "owner_device_id": c.device.device_id, "duration_ms": 5_000,
                "heartbeat_at": claimed_at})
            )]),
        )
        .await;

    bank_user(
        &h.inner.pool,
        &columns(&h).await,
        &Capabilities::unlimited(),
        &user,
        Channel::Assistant,
        now,
    )
    .await
    .expect("banking the user");

    let a_row = entry(&h, &a).await;
    assert_eq!(a_row["owner_device_id"], c.device.device_id, "{a_row}");
    assert_eq!(a_row["duration_ms"], 5_000, "{a_row}");
    assert_eq!(a_row["heartbeat_at"], claimed_at, "{a_row}");
}
