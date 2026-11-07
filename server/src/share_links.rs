//! The `share_links` table: what a user sends a client, so that the client
//! sees a read-only page of their own work without an account. A client can
//! have several links, each with a label and the sections its page shows. A
//! token is `kns_` and 40 random letters and digits. It is a different thing
//! from an API key (`crate::api_keys`): an API key opens the whole account, a
//! token opens one link's page and can change nothing.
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

/// The most links one client can have.
pub const MAX_PER_CLIENT: i64 = 10;

/// The longest label, in characters.
pub const LABEL_MAX: usize = 80;

/// A part of the page a link can show.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Section {
    /// The tasks with a running timer.
    Working,
    /// The month's tasks and time, with amounts when the link shows them.
    Month,
    /// The client's monthly goals, against the month's time.
    Goals,
}

impl Section {
    pub const ALL: [Section; 3] = [Section::Working, Section::Month, Section::Goals];

    /// The name stored and sent.
    pub fn name(self) -> &'static str {
        match self {
            Section::Working => "working",
            Section::Month => "month",
            Section::Goals => "goals",
        }
    }

    pub fn parse(name: &str) -> Option<Section> {
        Section::ALL.into_iter().find(|s| s.name() == name)
    }
}

/// What the owner chose for a link.
#[derive(Debug, Clone)]
pub struct Choices {
    /// What the owner calls the link; never on the page.
    pub label: String,
    /// At least one, each once.
    pub sections: Vec<Section>,
    /// Amounts in the month section.
    pub show_amounts: bool,
    /// The earliest month the page shows, YYYY-MM.
    pub start_month: String,
    /// The IANA zone months are counted in.
    pub timezone: String,
}

impl Choices {
    pub fn shows(&self, section: Section) -> bool {
        self.sections.contains(&section)
    }

    fn section_names(&self) -> Vec<String> {
        self.sections.iter().map(|s| s.name().to_string()).collect()
    }
}

/// The sections stored as `names`; a name this server does not know is left out.
fn sections_of(names: &[String]) -> Vec<Section> {
    names.iter().filter_map(|n| Section::parse(n)).collect()
}

/// A link as its owner's list shows it. `url` is `None` when the token no
/// longer opens, because `INTEGRATION_KEY_SECRET` changed: the owner revokes
/// the link and makes a new one.
#[derive(Debug, Serialize)]
pub struct LinkRow {
    pub id: String,
    pub client_id: String,
    pub label: String,
    pub url: Option<String>,
    pub sections: Vec<String>,
    pub show_amounts: bool,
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
fn sealed_as(link_id: &str) -> String {
    format!("share:{link_id}")
}

fn stamp(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// The stored fields of a row, before its token is opened.
struct Stored {
    id: String,
    client_id: String,
    label: String,
    token_nonce: Vec<u8>,
    token_sealed: Vec<u8>,
    sections: Vec<String>,
    show_amounts: bool,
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
        .open(user, &sealed_as(&stored.id), &sealed)
        .ok()
        .map(|token| link_url(web_app_origin, &token));
    LinkRow {
        id: stored.id,
        client_id: stored.client_id,
        label: stored.label,
        url,
        sections: stored.sections,
        show_amounts: stored.show_amounts,
        start_month: stored.start_month,
        timezone: stored.timezone,
        created_at: stamp(stored.created_at),
        last_viewed_at: stored.last_viewed_at.map(stamp),
    }
}

/// A new link of `user` to `client_id`, with a new token. The caller checks
/// that the client is the user's.
pub async fn create(
    pool: &PgPool,
    (sealer, web_app_origin): (&KeySealer, &str),
    user: &str,
    client_id: &str,
    choices: &Choices,
) -> Result<LinkRow, SaveError> {
    let token = random_token(TOKEN_PREFIX).map_err(SaveError::Random)?;
    let id = uuid::Uuid::new_v4().to_string();
    let sealed = sealer.seal(user, &sealed_as(&id), &token);
    // counted in the insert itself; two requests at the very same moment may
    // still pass the limit by one, which is harmless
    let stored = sqlx::query_as!(
        Stored,
        "INSERT INTO share_links (id, user_id, client_id, label, token_hash, token_nonce,
                                  token_sealed, sections, show_amounts, start_month, timezone)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
         WHERE (SELECT count(*) FROM share_links WHERE user_id = $2 AND client_id = $3) < $12
         RETURNING id, client_id, label, token_nonce, token_sealed, sections, show_amounts,
                   start_month, timezone, created_at, last_viewed_at",
        id,
        user,
        client_id,
        choices.label,
        &hash(&token)[..],
        sealed.nonce,
        sealed.ciphertext,
        &choices.section_names()[..],
        choices.show_amounts,
        choices.start_month,
        choices.timezone,
        MAX_PER_CLIENT,
    )
    .fetch_optional(pool)
    .await
    .map_err(SaveError::Database)?;
    let stored = stored.ok_or(SaveError::Full)?;
    Ok(row(stored, user, sealer, web_app_origin))
}

/// Why no link was made.
#[derive(Debug)]
pub enum SaveError {
    /// The client has `MAX_PER_CLIENT` links already.
    Full,
    /// No random bytes to make a token from.
    Random(getrandom::Error),
    Database(sqlx::Error),
}

/// `user`'s link `id` with new `choices`; its token stays, so a link already
/// sent keeps working. `None` when the user has no such link.
pub async fn update(
    pool: &PgPool,
    (sealer, web_app_origin): (&KeySealer, &str),
    user: &str,
    id: &str,
    choices: &Choices,
) -> Result<Option<LinkRow>, sqlx::Error> {
    let stored = sqlx::query_as!(
        Stored,
        "UPDATE share_links SET label = $3, sections = $4, show_amounts = $5,
                                start_month = $6, timezone = $7
         WHERE user_id = $1 AND id = $2
         RETURNING id, client_id, label, token_nonce, token_sealed, sections, show_amounts,
                   start_month, timezone, created_at, last_viewed_at",
        user,
        id,
        choices.label,
        &choices.section_names()[..],
        choices.show_amounts,
        choices.start_month,
        choices.timezone,
    )
    .fetch_optional(pool)
    .await?;
    Ok(stored.map(|s| row(s, user, sealer, web_app_origin)))
}

/// `user`'s links to clients that still exist, oldest first.
pub async fn list(
    pool: &PgPool,
    (sealer, web_app_origin): (&KeySealer, &str),
    user: &str,
) -> Result<Vec<LinkRow>, sqlx::Error> {
    let stored = sqlx::query_as!(
        Stored,
        "SELECT s.id, s.client_id, s.label, s.token_nonce, s.token_sealed, s.sections,
                s.show_amounts, s.start_month, s.timezone, s.created_at, s.last_viewed_at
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

/// Deletes `user`'s link `id`; false when there is none. Its token stops
/// working at once; the client's other links keep working.
pub async fn revoke(pool: &PgPool, user: &str, id: &str) -> Result<bool, sqlx::Error> {
    let done = sqlx::query!(
        "DELETE FROM share_links WHERE user_id = $1 AND id = $2",
        user,
        id,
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
        "SELECT id, user_id, client_id, label, sections, show_amounts, start_month, timezone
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
            label: r.label,
            sections: sections_of(&r.sections),
            show_amounts: r.show_amounts,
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
    fn sections_read_back_by_name_and_unknown_names_are_left_out() {
        for section in Section::ALL {
            assert_eq!(Section::parse(section.name()), Some(section));
        }
        let names = ["goals", "calendar", "working"].map(String::from);
        assert_eq!(sections_of(&names), vec![Section::Goals, Section::Working]);
    }

    #[test]
    fn the_token_follows_the_hash_so_it_reaches_no_server() {
        assert_eq!(
            link_url("https://app.example.test", "kns_abc"),
            "https://app.example.test/share#kns_abc"
        );
    }
}
