//! API keys: what a script sends as `Authorization: Bearer kny_…` to
//! `/api/v1`. A key is `kny_` and 40 random letters and digits; only its
//! SHA-256 is stored, with its first 8 characters after `kny_` so the user
//! can recognise it in the list. Users make and revoke keys with their
//! normal sign-in (`routes::api_keys`), never with a key.

use chrono::{DateTime, Duration, SecondsFormat, Utc};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::PgPool;

/// What every key starts with.
pub const KEY_PREFIX: &str = "kny_";
/// How many random characters follow the prefix.
pub const KEY_CHARS: usize = 40;
/// The most keys one account may have.
pub const MAX_KEYS: i64 = 25;
/// The lifetimes a key may have, in days; `None` is never expiring.
pub const EXPIRY_CHOICES: [i64; 3] = [30, 90, 365];
/// The longest name, in characters.
pub const MAX_NAME_CHARS: usize = 100;
/// How many characters after `kny_` the list shows.
const PREFIX_CHARS: usize = 8;
const ALPHABET: &[u8; 62] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/// The largest multiple of 62 a byte can hold: bytes from here up would
/// make the first letters likelier, so they are drawn again.
const UNBIASED_BELOW: u8 = 248;

/// A new key from the operating system's random source.
pub fn generate() -> Result<String, getrandom::Error> {
    random_token(KEY_PREFIX)
}

/// `prefix` and [`KEY_CHARS`] random letters and digits.
pub fn random_token(prefix: &str) -> Result<String, getrandom::Error> {
    let mut key = String::with_capacity(prefix.len() + KEY_CHARS);
    key.push_str(prefix);
    let mut drawn = 0;
    let mut bytes = [0u8; 64];
    while drawn < KEY_CHARS {
        getrandom::fill(&mut bytes)?;
        for byte in bytes.iter().filter(|b| **b < UNBIASED_BELOW) {
            if drawn == KEY_CHARS {
                break;
            }
            key.push(char::from(ALPHABET[usize::from(byte % 62)]));
            drawn += 1;
        }
    }
    Ok(key)
}

/// The SHA-256 of the whole key, as stored.
pub fn hash(key: &str) -> [u8; 32] {
    Sha256::digest(key.as_bytes()).into()
}

/// The characters the list shows to recognise `key` by.
pub fn prefix_of(key: &str) -> &str {
    &key[KEY_PREFIX.len()..KEY_PREFIX.len() + PREFIX_CHARS]
}

/// True for `kny_` followed by exactly 40 ASCII letters and digits: the
/// only tokens looked up as keys.
pub fn looks_like_key(token: &str) -> bool {
    has_token_shape(token, KEY_PREFIX)
}

/// True for `prefix` followed by exactly [`KEY_CHARS`] ASCII letters and digits.
pub fn has_token_shape(token: &str, prefix: &str) -> bool {
    token.strip_prefix(prefix).is_some_and(|rest| {
        rest.len() == KEY_CHARS && rest.bytes().all(|b| b.is_ascii_alphanumeric())
    })
}

/// A key as the list shows it: never the key or its hash.
#[derive(Debug, Serialize)]
pub struct KeyRow {
    pub id: String,
    pub name: String,
    pub prefix: String,
    pub created_at: String,
    pub expires_at: Option<String>,
    pub last_used_at: Option<String>,
    pub expired: bool,
    /// Reads only: the REST gate refuses its writes.
    pub read_only: bool,
}

/// A key just made: its row and, this once, the key itself.
#[derive(Debug, Serialize)]
pub struct Created {
    pub key: String,
    #[serde(flatten)]
    pub row: KeyRow,
}

/// What a bearer key turned out to be.
#[derive(Debug, PartialEq, Eq)]
pub enum Lookup {
    Valid {
        user_id: String,
        id: String,
        read_only: bool,
    },
    Expired,
    Unknown,
}

/// Why no key was made.
#[derive(Debug)]
pub enum CreateError {
    /// The account already has [`MAX_KEYS`].
    TooMany,
    /// No random bytes to make a key from.
    Random(getrandom::Error),
    Database(sqlx::Error),
}

impl From<sqlx::Error> for CreateError {
    fn from(err: sqlx::Error) -> Self {
        CreateError::Database(err)
    }
}

fn stamp(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// The stored times of a key.
struct Times {
    read_only: bool,
    created_at: DateTime<Utc>,
    expires_at: Option<DateTime<Utc>>,
    last_used_at: Option<DateTime<Utc>>,
}

fn row(id: String, name: String, prefix: String, times: Times, now: DateTime<Utc>) -> KeyRow {
    KeyRow {
        id,
        name,
        prefix,
        created_at: stamp(times.created_at),
        expires_at: times.expires_at.map(stamp),
        last_used_at: times.last_used_at.map(stamp),
        expired: times.expires_at.is_some_and(|at| at <= now),
        read_only: times.read_only,
    }
}

/// Whose `key` is, as of `now`; a key at its expiry instant has expired.
pub async fn lookup(pool: &PgPool, key: &str, now: DateTime<Utc>) -> Result<Lookup, sqlx::Error> {
    let found = sqlx::query!(
        "SELECT id, user_id, expires_at, read_only FROM api_keys WHERE key_hash = $1",
        &hash(key)[..],
    )
    .fetch_optional(pool)
    .await?;
    Ok(match found {
        None => Lookup::Unknown,
        Some(found) if found.expires_at.is_some_and(|at| at <= now) => Lookup::Expired,
        Some(found) => Lookup::Valid {
            user_id: found.user_id,
            id: found.id,
            read_only: found.read_only,
        },
    })
}

/// Notes that key `id` was used, at most once a minute.
pub async fn touch(pool: &PgPool, id: &str) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "UPDATE api_keys SET last_used_at = now() \
         WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')",
        id,
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// `user`'s keys, newest first.
pub async fn list(pool: &PgPool, user: &str) -> Result<Vec<KeyRow>, sqlx::Error> {
    let now = Utc::now();
    let rows = sqlx::query!(
        "SELECT id, name, prefix, created_at, expires_at, last_used_at, read_only FROM api_keys \
         WHERE user_id = $1 ORDER BY created_at DESC, id",
        user,
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let times = Times {
                read_only: r.read_only,
                created_at: r.created_at,
                expires_at: r.expires_at,
                last_used_at: r.last_used_at,
            };
            row(r.id, r.name, r.prefix, times, now)
        })
        .collect())
}

/// Makes a key named `name` for `user`, expiring after `expires_in_days`
/// (`None`: never), for reading only when `read_only`. Counts and inserts under a per-account lock, so two
/// requests at once cannot pass the limit together.
pub async fn create(
    pool: &PgPool,
    user: &str,
    name: &str,
    expires_in_days: Option<i64>,
    read_only: bool,
) -> Result<Created, CreateError> {
    let key = generate().map_err(CreateError::Random)?;
    let now = Utc::now();
    let expires_at = expires_in_days.map(|days| now + Duration::days(days));
    let mut tx = pool.begin().await?;
    sqlx::query_scalar!(
        r#"SELECT 1 AS "locked!" FROM pg_advisory_xact_lock(hashtextextended('api_keys:' || $1, 0))"#,
        user
    )
    .fetch_one(&mut *tx)
    .await?;
    let held = sqlx::query_scalar!(
        r#"SELECT COUNT(*) AS "count!" FROM api_keys WHERE user_id = $1"#,
        user
    )
    .fetch_one(&mut *tx)
    .await?;
    if held >= MAX_KEYS {
        return Err(CreateError::TooMany);
    }
    let id = uuid::Uuid::new_v4().to_string();
    let prefix = prefix_of(&key).to_string();
    let created_at = sqlx::query_scalar!(
        "INSERT INTO api_keys (id, user_id, name, key_hash, prefix, created_at, expires_at, read_only) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING created_at",
        id,
        user,
        name,
        &hash(&key)[..],
        prefix,
        now,
        expires_at,
        read_only,
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    let times = Times {
        read_only,
        created_at,
        expires_at,
        last_used_at: None,
    };
    Ok(Created {
        key,
        row: row(id, name.to_string(), prefix, times, now),
    })
}

/// Deletes `user`'s key `id`; false when they have none by that id.
pub async fn revoke(pool: &PgPool, user: &str, id: &str) -> Result<bool, sqlx::Error> {
    let done = sqlx::query!(
        "DELETE FROM api_keys WHERE id = $1 AND user_id = $2",
        id,
        user
    )
    .execute(pool)
    .await?;
    Ok(done.rows_affected() == 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    #[test]
    fn a_key_has_the_prefix_and_40_alphanumerics() {
        let keys: std::collections::HashSet<String> =
            (0..1000).map(|_| generate().unwrap()).collect();
        assert_eq!(keys.len(), 1000, "every key is different");
        for key in &keys {
            assert!(key.starts_with("kny_"), "{key}");
            assert_eq!(key.len(), 44, "{key}");
            assert!(key[4..].chars().all(|c| c.is_ascii_alphanumeric()), "{key}");
            assert!(looks_like_key(key), "{key}");
        }
    }

    #[test]
    fn every_letter_and_digit_turns_up() {
        let seen: std::collections::HashSet<char> = (0..500)
            .flat_map(|_| generate().unwrap()[4..].chars().collect::<Vec<_>>())
            .collect();
        assert_eq!(seen.len(), 62, "all of A-Z, a-z, 0-9 appear");
    }

    #[test]
    fn the_hash_is_sha256_of_the_whole_key() {
        let key = format!("kny_{}", "a".repeat(40));
        let expected: [u8; 32] = Sha256::digest(key.as_bytes()).into();
        assert_eq!(hash(&key), expected);
    }

    #[test]
    fn the_prefix_is_the_first_8_characters_after_kny() {
        assert_eq!(
            prefix_of("kny_AbCdEfGh0123456789012345678901234567890x"),
            "AbCdEfGh"
        );
    }

    #[test]
    fn looks_like_key_refuses_near_misses() {
        let good = format!("kny_{}", "a".repeat(40));
        assert!(looks_like_key(&good));
        for bad in [
            format!("kny_{}", "a".repeat(39)),
            format!("kny_{}", "a".repeat(41)),
            format!("kny_{}-", "a".repeat(39)),
            format!("KNY_{}", "a".repeat(40)),
            format!("kny_{}\n", "a".repeat(40)),
            format!("kny_{}é", "a".repeat(39)),
        ] {
            assert!(!looks_like_key(&bad), "{bad:?}");
        }
    }
}
