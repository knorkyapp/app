//! `beat`, the banker's whole round: it banks every user with a running
//! assistant entry. It touches every such user in the shared database, so
//! it lives alone in this binary (test binaries run one after another) and
//! asserts only on its own user's rows. The per-user rules are in
//! `mcp_banker.rs`.

mod common;

use chrono::Duration;
use common::banker::{entry, fixed_now, iso, mcp_start, set_banked};
use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use sync_api::capabilities::Capabilities;
use sync_api::mcp::banker::{beat, BEAT};
use sync_api::schema;

#[test]
fn the_banker_beats_every_fifteen_seconds() {
    assert_eq!(BEAT, std::time::Duration::from_secs(15));
}

#[tokio::test]
async fn a_beat_banks_every_user_with_a_running_assistant_entry() {
    let h = McpHarness::start().await;
    let user = unique_user_id("banker-beat");
    let c = seed_catalog(&h, &user).await;
    let a = mcp_start(&h, &user, &c.open).await;
    let now = fixed_now();
    set_banked(&h, &a, 1_000, &iso(now - Duration::seconds(45))).await;
    let columns = schema::load(&h.inner.pool)
        .await
        .expect("loading the synced columns");

    let banked = beat(&h.inner.pool, &columns, &Capabilities::unlimited(), now)
        .await
        .expect("a beat");

    assert!(banked >= 1, "at least this test's user was banked");
    let a_row = entry(&h, &a).await;
    // One timer runs: the 45 s since the last beat count in full.
    assert_eq!(a_row["duration_ms"], 46_000, "{a_row}");
    assert_eq!(a_row["heartbeat_at"], iso(now), "{a_row}");
}
