//! Reading and writing an account's capabilities. One row per account; an
//! account without a row has the server's default.

use serde_json::Value;
use sqlx::{PgConnection, PgPool};

use super::Capabilities;

/// The account's stored capabilities, or `default` when it has no row or the
/// stored document no longer parses (a format this server does not read must
/// not lock the account out).
pub async fn load(
    conn: &mut PgConnection,
    user_id: &str,
    default: &Capabilities,
) -> Result<Capabilities, sqlx::Error> {
    let stored: Option<Value> = sqlx::query_scalar!(
        "SELECT capabilities FROM account_capabilities WHERE user_id = $1",
        user_id
    )
    .fetch_optional(conn)
    .await?;
    let Some(stored) = stored else {
        return Ok(default.clone());
    };
    match Capabilities::parse(&stored) {
        Ok(capabilities) => Ok(capabilities),
        Err(error) => {
            tracing::warn!(
                user = user_id,
                %error,
                "stored capabilities do not parse; using the default"
            );
            Ok(default.clone())
        }
    }
}

/// Stores `capabilities` for the account, replacing any earlier value.
pub async fn save(
    pool: &PgPool,
    user_id: &str,
    capabilities: &Capabilities,
) -> Result<(), sqlx::Error> {
    let document = serde_json::to_value(capabilities).map_err(|e| sqlx::Error::Encode(e.into()))?;
    sqlx::query!(
        "INSERT INTO account_capabilities (user_id, capabilities) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE
         SET capabilities = EXCLUDED.capabilities, updated_at = now()",
        user_id,
        document
    )
    .execute(pool)
    .await?;
    Ok(())
}
