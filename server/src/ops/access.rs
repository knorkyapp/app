//! Who may use the operations through MCP or REST at all: accounts whose
//! plan has the `api` feature.

use sqlx::PgPool;

use super::error::OpError;
use crate::capabilities::enforce::NEEDS_PAID_PLAN;
use crate::capabilities::{store, Capabilities, API_FEATURE};

/// `PaidPlan` unless `user`'s capabilities (or `default`, without stored
/// ones) include the `api` feature.
pub async fn require_api(pool: &PgPool, default: &Capabilities, user: &str) -> Result<(), OpError> {
    let mut conn = pool.acquire().await?;
    let capabilities = store::load(&mut conn, user, default).await?;
    if capabilities.features.iter().any(|f| f == API_FEATURE) {
        Ok(())
    } else {
        Err(OpError::PaidPlan(NEEDS_PAID_PLAN.to_string()))
    }
}
