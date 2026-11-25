//! The `project_share_links` table: a link to one project for a guest, who
//! sees its to-dos, adds new ones and ticks them done without an account.
//! Each link names its guest. Tasks a guest adds are the owner's, written
//! through the apps' own write path (`crate::ops::guest`), with the guest's
//! name in an "Author" task field of the project.
//!
//! A token is `knp_` and 40 random letters and digits: never a client link's
//! `kns_`, nor an API key. Like a client link's, it is matched by its SHA-256
//! and sealed (`crate::sealed`) so its owner can copy the link again.

use chrono::{DateTime, SecondsFormat, Utc};
use serde::Serialize;
use serde_json::json;
use sqlx::{PgConnection, PgPool};

use crate::api_keys::{has_token_shape, hash, random_token};
use crate::capabilities::Capabilities;
use crate::ops::channel::Channel;
use crate::ops::clock::{iso, new_id};
use crate::ops::error::OpError;
use crate::ops::writes::Writer;
use crate::schema::Columns;
use crate::sealed::{KeySealer, Sealed};

/// What every token starts with.
pub const TOKEN_PREFIX: &str = "knp_";

/// The most links one project can have.
pub const MAX_PER_PROJECT: i64 = 20;

/// The longest guest name and field label, in characters: a task field's
/// label is at most this long in the app too.
pub const NAME_MAX: usize = 80;

/// A link as its owner's list shows it. `url` is `None` when the token no
/// longer opens, because `INTEGRATION_KEY_SECRET` changed: the owner revokes
/// the link and makes a new one.
#[derive(Debug, Serialize)]
pub struct LinkRow {
    pub id: String,
    pub project_id: String,
    pub guest_name: String,
    pub url: Option<String>,
    pub created_at: String,
    pub last_viewed_at: Option<String>,
}

/// A link a token turned out to be.
#[derive(Debug, Clone)]
pub struct Found {
    pub id: String,
    pub user_id: String,
    pub project_id: String,
    pub guest_name: String,
    pub field_id: String,
}

/// True for `knp_` followed by exactly 40 ASCII letters and digits: the only
/// tokens looked up.
pub fn looks_like_token(token: &str) -> bool {
    has_token_shape(token, TOKEN_PREFIX)
}

/// The address the guest opens: the share page, which tells the two kinds of
/// link apart by their prefix. The token follows the `#`, which a browser
/// never sends to a server.
pub fn link_url(web_app_origin: &str, token: &str) -> String {
    format!("{web_app_origin}/share#{token}")
}

/// What the token's seal is bound to: moved to another row, it does not open.
fn sealed_as(link_id: &str) -> String {
    format!("project-share:{link_id}")
}

fn stamp(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// The stored fields of a row, before its token is opened.
struct Stored {
    id: String,
    project_id: String,
    guest_name: String,
    token_nonce: Vec<u8>,
    token_sealed: Vec<u8>,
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
        project_id: stored.project_id,
        guest_name: stored.guest_name,
        url,
        created_at: stamp(stored.created_at),
        last_viewed_at: stored.last_viewed_at.map(stamp),
    }
}

/// Why no link was made.
#[derive(Debug)]
pub enum SaveError {
    /// The project has `MAX_PER_PROJECT` links already.
    Full,
    /// No random bytes to make a token from.
    Random(getrandom::Error),
    /// The project is not the user's, or making its field failed.
    Op(OpError),
}

impl From<sqlx::Error> for SaveError {
    fn from(err: sqlx::Error) -> Self {
        SaveError::Op(OpError::Database(err))
    }
}

/// What making a link needs besides the link itself.
pub struct Setup<'a> {
    pub sealer: &'a KeySealer,
    pub web_app_origin: &'a str,
    pub columns: &'a Columns,
    pub default: &'a Capabilities,
}

/// A new link of `user` to their live project `project_id` for `guest_name`.
/// The guest's name goes into the field another live link of the project
/// already uses, or into a new text field labelled `field_label` on the
/// project, written as the owner's like any other change.
pub async fn create(
    pool: &PgPool,
    setup: &Setup<'_>,
    user: &str,
    project_id: &str,
    guest_name: &str,
    field_label: &str,
) -> Result<LinkRow, SaveError> {
    let token = random_token(TOKEN_PREFIX).map_err(SaveError::Random)?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, Channel::Guest, setup.columns, setup.default)
        .await
        .map_err(SaveError::Op)?;
    let workspace_id = sqlx::query_scalar!(
        "SELECT workspace_id FROM projects WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL",
        user,
        project_id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(SaveError::Op(OpError::NotFound("project")))?;
    let links = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM project_share_links WHERE user_id = $1 AND project_id = $2"#,
        user,
        project_id,
    )
    .fetch_one(&mut *tx)
    .await?;
    if links >= MAX_PER_PROJECT {
        return Err(SaveError::Full);
    }
    let field_id = match guest_field(&mut tx, user, project_id).await? {
        Some(id) => id,
        None => new_guest_field(&mut tx, &mut writer, &workspace_id, project_id, field_label)
            .await
            .map_err(SaveError::Op)?,
    };
    let id = new_id();
    let sealed = setup.sealer.seal(user, &sealed_as(&id), &token);
    let stored = sqlx::query_as!(
        Stored,
        "INSERT INTO project_share_links (id, user_id, project_id, guest_name, field_id,
                                          token_hash, token_nonce, token_sealed)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, project_id, guest_name, token_nonce, token_sealed, created_at,
                   last_viewed_at",
        id,
        user,
        project_id,
        guest_name,
        field_id,
        &hash(&token)[..],
        sealed.nonce,
        sealed.ciphertext,
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(row(stored, user, setup.sealer, setup.web_app_origin))
}

/// The live field of the project's oldest link whose field is still a live
/// field of the project, if any: where a guest's name goes.
pub(crate) async fn guest_field(
    conn: &mut PgConnection,
    user: &str,
    project_id: &str,
) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar!(
        "SELECT l.field_id FROM project_share_links l
         JOIN task_fields f ON f.id = l.field_id AND f.user_id = l.user_id
          AND f.project_id = l.project_id AND f.deleted_at IS NULL
         WHERE l.user_id = $1 AND l.project_id = $2
         ORDER BY l.created_at, l.id LIMIT 1",
        user,
        project_id,
    )
    .fetch_optional(conn)
    .await
}

/// A text field of the project, after its last field, as the app's
/// `createTaskField` writes it.
async fn new_guest_field(
    conn: &mut PgConnection,
    writer: &mut Writer<'_>,
    workspace_id: &str,
    project_id: &str,
    label: &str,
) -> Result<String, OpError> {
    let sort_order = sqlx::query_scalar!(
        r#"SELECT COALESCE(MAX(sort_order) + 1, 0) AS "n!" FROM task_fields
           WHERE user_id = $1 AND workspace_id = $2 AND client_id IS NULL
             AND project_id = $3 AND deleted_at IS NULL"#,
        writer.user_id(),
        workspace_id,
        project_id,
    )
    .fetch_one(&mut *conn)
    .await?;
    let id = new_id();
    let now = iso(Utc::now());
    writer
        .put(
            conn,
            "task_fields",
            &id,
            json!({
                "workspace_id": workspace_id,
                "client_id": null,
                "project_id": project_id,
                "label": label,
                "type": "text",
                "config": "{\"options\":[]}",
                "sort_order": sort_order,
                "created_at": now,
                "updated_at": now,
                "deleted_at": null,
            }),
        )
        .await?;
    Ok(id)
}

/// `user`'s links to projects that still exist, oldest first.
pub async fn list(
    pool: &PgPool,
    (sealer, web_app_origin): (&KeySealer, &str),
    user: &str,
) -> Result<Vec<LinkRow>, sqlx::Error> {
    let stored = sqlx::query_as!(
        Stored,
        "SELECT s.id, s.project_id, s.guest_name, s.token_nonce, s.token_sealed,
                s.created_at, s.last_viewed_at
         FROM project_share_links s
         JOIN projects p ON p.id = s.project_id AND p.user_id = s.user_id AND p.deleted_at IS NULL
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
/// working at once; the tasks its guest added stay.
pub async fn revoke(pool: &PgPool, user: &str, id: &str) -> Result<bool, sqlx::Error> {
    let done = sqlx::query!(
        "DELETE FROM project_share_links WHERE user_id = $1 AND id = $2",
        user,
        id,
    )
    .execute(pool)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Deletes `user`'s links to projects that are deleted or gone, inside the
/// upload that deleted them. A project brought back later gets no working
/// link with it.
pub async fn forget_deleted_projects(
    conn: &mut PgConnection,
    user: &str,
) -> Result<u64, sqlx::Error> {
    let done = sqlx::query!(
        "DELETE FROM project_share_links s WHERE s.user_id = $1 AND NOT EXISTS (
             SELECT 1 FROM projects p
             WHERE p.user_id = s.user_id AND p.id = s.project_id AND p.deleted_at IS NULL)",
        user,
    )
    .execute(conn)
    .await?;
    Ok(done.rows_affected())
}

/// The link `token` opens, if any.
pub async fn lookup(pool: &PgPool, token: &str) -> Result<Option<Found>, sqlx::Error> {
    sqlx::query_as!(
        Found,
        "SELECT id, user_id, project_id, guest_name, field_id
         FROM project_share_links WHERE token_hash = $1",
        &hash(token)[..],
    )
    .fetch_optional(pool)
    .await
}

/// The guests of `user`'s project `project`, oldest link first: every link
/// that still works names one. The guest page shows who else is invited.
pub async fn guest_names(
    pool: &PgPool,
    user: &str,
    project: &str,
) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT guest_name FROM project_share_links
         WHERE user_id = $1 AND project_id = $2
         ORDER BY created_at, id",
    )
    .bind(user)
    .bind(project)
    .fetch_all(pool)
    .await
}

/// Notes that link `id` was opened, at most once a minute.
pub async fn touch(pool: &PgPool, id: &str) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "UPDATE project_share_links SET last_viewed_at = now()
         WHERE id = $1 AND (last_viewed_at IS NULL OR last_viewed_at < now() - interval '1 minute')",
        id,
    )
    .execute(pool)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_project_token_is_neither_a_client_token_nor_an_api_key() {
        let token = random_token(TOKEN_PREFIX).unwrap();
        assert!(looks_like_token(&token), "{token}");
        assert!(!crate::share_links::looks_like_token(&token), "{token}");
        assert!(!crate::api_keys::looks_like_key(&token), "{token}");
        let client = random_token(crate::share_links::TOKEN_PREFIX).unwrap();
        assert!(!looks_like_token(&client), "{client}");
    }

    #[test]
    fn the_token_follows_the_hash_so_it_reaches_no_server() {
        assert_eq!(
            link_url("https://app.example.test", "knp_abc"),
            "https://app.example.test/share#knp_abc"
        );
    }
}
