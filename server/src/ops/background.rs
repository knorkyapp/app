//! The server's background work, on every deployment: the banker, and the
//! once-a-minute sweep of the per-user rate limits.

use std::sync::Arc;
use std::time::Duration;

use sqlx::PgPool;
use tokio::task::JoinHandle;

use super::banker;
use super::limits::Limits;
use crate::capabilities::Capabilities;
use crate::schema::Columns;

/// How often the rate limits forget callers that are back to a full bucket.
const SWEEP_INTERVAL: Duration = Duration::from_secs(60);

/// Starts the banker and the limits' sweep; both run until aborted.
pub fn spawn(
    pool: PgPool,
    columns: Arc<Columns>,
    default: Arc<Capabilities>,
    limits: Arc<Limits>,
) -> [JoinHandle<()>; 2] {
    let banker = tokio::spawn(banker::run(pool, columns, default));
    let sweep = tokio::spawn(async move {
        let mut tick = tokio::time::interval(SWEEP_INTERVAL);
        loop {
            tick.tick().await;
            limits.sweep();
        }
    });
    [banker, sweep]
}
