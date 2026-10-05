//! The `integration_keys` table: one sealed API key per user and provider.

use sqlx::PgPool;

use crate::sealed::Sealed;

pub async fn load(
    pool: &PgPool,
    user_id: &str,
    provider: &str,
) -> Result<Option<Sealed>, sqlx::Error> {
    let row: Option<(Vec<u8>, Vec<u8>)> = sqlx::query_as(
        "SELECT nonce, ciphertext FROM integration_keys WHERE user_id = $1 AND provider = $2",
    )
    .bind(user_id)
    .bind(provider)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|(nonce, ciphertext)| Sealed { nonce, ciphertext }))
}

pub async fn store(
    pool: &PgPool,
    user_id: &str,
    provider: &str,
    sealed: &Sealed,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO integration_keys (user_id, provider, nonce, ciphertext)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, provider)
         DO UPDATE SET nonce = EXCLUDED.nonce, ciphertext = EXCLUDED.ciphertext, updated_at = now()",
    )
    .bind(user_id)
    .bind(provider)
    .bind(&sealed.nonce)
    .bind(&sealed.ciphertext)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn delete(pool: &PgPool, user_id: &str, provider: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM integration_keys WHERE user_id = $1 AND provider = $2")
        .bind(user_id)
        .bind(provider)
        .execute(pool)
        .await?;
    Ok(())
}
