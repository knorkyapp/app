//! The `share_links` table: what a user sends a client, so that the client
//! sees a read-only page of their own work without an account. A token is
//! `kns_` and 40 random letters and digits. It is a different thing from an
//! API key (`crate::api_keys`): an API key opens the whole account, a token
//! opens one client's page and can change nothing.
//!
//! Requests are matched by the token's SHA-256. The token is also sealed
//! (`crate::sealed`), so that its owner can copy the link again later.

use chrono::{DateTime, SecondsFormat, Utc};
use serde::Serialize;
use sqlx::{PgConnection, PgPool};

use crate::api_keys::{has_token_shape, hash, random_token};
use crate::sealed::{KeySealer, Sealed};

/// What every token starts with.
pub const TOKEN_PREFIX: &str = "kns_";

/// What the owner chose to show.
#[derive(Debug, Clone)]
pub struct Choices {
    pub show_amounts: bool,
    pub show_goals: bool,
    /// The earliest month the page shows, YYYY-MM.
    pub start_month: String,
    /// The IANA zone months are counted in.
    pub timezone: String,
}

/// A link as its owner's list shows it. `url` is `None` when the token no
/// longer opens, because `INTEGRATION_KEY_SECRET` changed: the owner revokes
/// the link and makes a new one.
#[derive(Debug, Serialize)]
pub struct LinkRow {
    pub client_id: String,
    pub url: Option<String>,
    pub show_amounts: bool,
    pub show_goals: bool,
    pub start_month: String,
    pub timezone: String,
    pub created_at: String,
    pub last_viewed_at: Option<String>,
}

/// A link a token turned out to be.
#[derive(Debug, Clone)]
pub struct Found {
    pub id: String,
    pub user_id: String,
    pub client_id: String,
    pub choices: Choices,
}

/// A task with a running timer.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Working {
    pub task: String,
    pub project: String,
}

/// True for `kns_` followed by exactly 40 ASCII letters and digits: the only
/// tokens looked up.
pub fn looks_like_token(token: &str) -> bool {
    has_token_shape(token, TOKEN_PREFIX)
}

/// The address the client opens. The token follows the `#`, which a browser
/// never sends to a server, so it reaches no server's log.
pub fn link_url(web_app_origin: &str, token: &str) -> String {
    format!("{web_app_origin}/share#{token}")
}

/// What the token's seal is bound to: moved to another row, it does not open.
fn sealed_as(client_id: &str) -> String {
    format!("share:{client_id}")
}

fn stamp(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// The stored fields of a row, before its token is opened.
struct Stored {
    client_id: String,
    token_nonce: Vec<u8>,
    token_sealed: Vec<u8>,
    show_amounts: bool,
    show_goals: bool,
    start_month: String,
    timezone: String,
    created_at: DateTime<Utc>,
    last_viewed_at: Option<DateTime<Utc>>,
}

fn row(stored: Stored, user: &str, sealer: &KeySealer, web_app_origin: &str) -> LinkRow {
    let sealed = Sealed {
        nonce: stored.token_nonce,
        ciphertext: stored.token_sealed,
    };
    let url = sealer
        .open(user, &sealed_as(&stored.client_id), &sealed)
        .ok()
        .map(|token| link_url(web_app_origin, &token));
    LinkRow {
        client_id: stored.client_id,
        url,
        show_amounts: stored.show_amounts,
        show_goals: stored.show_goals,
        start_month: stored.start_month,
        timezone: stored.timezone,
        created_at: stamp(stored.created_at),
        last_viewed_at: stored.last_viewed_at.map(stamp),
    }
}

/// `user`'s link to `client_id` with `choices`: a new one, or the existing
/// one with its token unchanged, so a link already sent keeps working.
pub async fn save(
    pool: &PgPool,
    (sealer, web_app_origin): (&KeySealer, &str),
    user: &str,
    client_id: &str,
    choices: &Choices,
) -> Result<LinkRow, SaveError> {
    let token = random_token(TOKEN_PREFIX).map_err(SaveError::Random)?;
    let sealed = sealer.seal(user, &sealed_as(client_id), &token);
    let id = uuid::Uuid::new_v4().to_string();
    let stored = sqlx::query_as!(
        Stored,
        "INSERT INTO share_links (id, user_id, client_id, token_hash, token_nonce, token_sealed,
                                  show_amounts, show_goals, start_month, timezone)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (user_id, client_id) DO UPDATE SET
           show_amounts = EXCLUDED.show_amounts,
           show_goals = EXCLUDED.show_goals,
           start_month = EXCLUDED.start_month,
           timezone = EXCLUDED.timezone
         RETURNING client_id, token_nonce, token_sealed, show_amounts, show_goals,
                   start_month, timezone, created_at, last_viewed_at",
        id,
        user,
        client_id,
        &hash(&token)[..],
        sealed.nonce,
        sealed.ciphertext,
        choices.show_amounts,
        choices.show_goals,
        choices.start_month,
        choices.timezone,
    )
    .fetch_one(pool)
    .await
    .map_err(SaveError::Database)?;
    Ok(row(stored, user, sealer, web_app_origin))
}

/// Why no link was saved.
#[derive(Debug)]
pub enum SaveError {
    /// No random bytes to make a token from.
    Random(getrandom::Error),
    Database(sqlx::Error),
}

/// `user`'s links to clients that still exist.
pub async fn list(
    pool: &PgPool,
    (sealer, web_app_origin): (&KeySealer, &str),
    user: &str,
) -> Result<Vec<LinkRow>, sqlx::Error> {
    let stored = sqlx::query_as!(
        Stored,
        "SELECT s.client_id, s.token_nonce, s.token_sealed, s.show_amounts, s.show_goals,
                s.start_month, s.timezone, s.created_at, s.last_viewed_at
         FROM share_links s
         JOIN clients c ON c.id = s.client_id AND c.user_id = s.user_id AND c.deleted_at IS NULL
         WHERE s.user_id = $1
         ORDER BY s.created_at, s.id",
        user,
    )
    .fetch_all(pool)
    .await?;
    Ok(stored
        .into_iter()
        .map(|s| row(s, user, sealer, web_app_origin))
        .collect())
}

/// Deletes `user`'s link to `client_id`; false when there is none. The token
/// stops working at once.
pub async fn revoke(pool: &PgPool, user: &str, client_id: &str) -> Result<bool, sqlx::Error> {
    let done = sqlx::query!(
        "DELETE FROM share_links WHERE user_id = $1 AND client_id = $2",
        user,
        client_id,
    )
    .execute(pool)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Deletes `user`'s links to clients that are deleted or gone, inside the
/// upload that deleted them. A client brought back later gets no working
/// link with it: its owner makes a new one.
pub async fn forget_deleted_clients(
    conn: &mut PgConnection,
    user: &str,
) -> Result<u64, sqlx::Error> {
    let done = sqlx::query!(
        "DELETE FROM share_links s WHERE s.user_id = $1 AND NOT EXISTS (            SELECT 1 FROM clients c            WHERE c.user_id = s.user_id AND c.id = s.client_id AND c.deleted_at IS NULL)",
        user,
    )
    .execute(conn)
    .await?;
    Ok(done.rows_affected())
}

/// The link `token` opens, if any.
pub async fn lookup(pool: &PgPool, token: &str) -> Result<Option<Found>, sqlx::Error> {
    let found = sqlx::query!(
        "SELECT id, user_id, client_id, show_amounts, show_goals, start_month, timezone
         FROM share_links WHERE token_hash = $1",
        &hash(token)[..],
    )
    .fetch_optional(pool)
    .await?;
    Ok(found.map(|r| Found {
        id: r.id,
        user_id: r.user_id,
        client_id: r.client_id,
        choices: Choices {
            show_amounts: r.show_amounts,
            show_goals: r.show_goals,
            start_month: r.start_month,
            timezone: r.timezone,
        },
    }))
}

/// Notes that link `id` was opened, at most once a minute.
pub async fn touch(pool: &PgPool, id: &str) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "UPDATE share_links SET last_viewed_at = now()
         WHERE id = $1 AND (last_viewed_at IS NULL OR last_viewed_at < now() - interval '1 minute')",
        id,
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// The tasks of `client_id` with a running timer. Only names: how long a timer
/// has run would show that its time is split with work for someone else.
pub async fn working_now(
    pool: &PgPool,
    user: &str,
    client_id: &str,
) -> Result<Vec<Working>, sqlx::Error> {
    sqlx::query_as!(
        Working,
        "SELECT DISTINCT t.title AS task, p.name AS project
         FROM time_entries e
         JOIN tasks t ON t.id = e.task_id AND t.user_id = $1 AND t.deleted_at IS NULL
         JOIN projects p ON p.id = t.project_id AND p.user_id = $1 AND p.deleted_at IS NULL
         JOIN workspaces w ON w.id = p.workspace_id AND w.user_id = $1 AND w.deleted_at IS NULL
         WHERE e.user_id = $1 AND e.end_time IS NULL AND e.deleted_at IS NULL
           AND p.client_id = $2
         ORDER BY t.title, p.name",
        user,
        client_id,
    )
    .fetch_all(pool)
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_token_is_not_an_api_key_and_an_api_key_is_not_a_token() {
        let token = random_token(TOKEN_PREFIX).unwrap();
        assert!(looks_like_token(&token), "{token}");
        assert!(!crate::api_keys::looks_like_key(&token), "{token}");
        let key = crate::api_keys::generate().unwrap();
        assert!(!looks_like_token(&key), "{key}");
    }

    #[test]
    fn the_token_follows_the_hash_so_it_reaches_no_server() {
        assert_eq!(
            link_url("https://app.example.test", "kns_abc"),
            "https://app.example.test/share#kns_abc"
        );
    }
}
