//! The server's background work runs on every deployment, with or without
//! MCP: the banker banks the timers the API started. Alone in its binary,
//! since its banker banks every user in the shared database.

mod common;

use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use common::banker::{entry, hand_to_api, iso, mcp_start, set_banked};
use common::mcp::{seed_catalog, McpHarness};
use common::unique_user_id;
use sync_api::capabilities::Capabilities;
use sync_api::ops::{background, limits::Limits};
use sync_api::schema;

#[tokio::test]
async fn the_background_banks_api_timers_without_any_mcp_state() {
    let h = McpHarness::start().await;
    let user = unique_user_id("background");
    let c = seed_catalog(&h, &user).await;
    let a = mcp_start(&h, &user, &c.open).await;
    hand_to_api(&h, "time_entries", &a).await;
    let rewound = iso(Utc::now() - chrono::Duration::seconds(45));
    set_banked(&h, &a, 1_000, &rewound).await;
    let columns = schema::load(&h.inner.pool)
        .await
        .expect("loading the synced columns");

    let handles = background::spawn(
        h.inner.pool.clone(),
        Arc::new(columns),
        Arc::new(Capabilities::unlimited()),
        Arc::new(Limits::new()),
    );

    // The banker's first beat runs at once, but it banks every running
    // assistant and API timer left in the shared test database first.
    let mut banked = false;
    for _ in 0..1200 {
        if entry(&h, &a).await["heartbeat_at"] != rewound {
            banked = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    for handle in handles {
        handle.abort();
    }
    assert!(
        banked,
        "the API's timer was banked: {}",
        entry(&h, &a).await
    );
}
