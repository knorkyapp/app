//! What the catalog's writes share: the workspaces, and names and colours
//! checked as the app checks them (`src/domain/schemas.ts`).

use serde_json::{json, Value};
use sqlx::{PgExecutor, PgPool};

use super::error::OpError;

/// The colour a new tag, client or project gets when none is given: the
/// first of the app's presets (`src/utils/colors.ts`).
pub const DEFAULT_COLOR: &str = "#3257e8";

/// The longest name of a tag, client or project, in characters.
pub const NAME_MAX_CHARS: usize = 200;

/// `name` trimmed, 1–[`NAME_MAX_CHARS`] characters, or refused naming `what`.
pub fn valid_name(name: &str, what: &str) -> Result<String, OpError> {
    let name = name.trim();
    let chars = name.chars().count();
    if chars == 0 || chars > NAME_MAX_CHARS {
        return Err(OpError::Refused(format!(
            "The {what}'s name must be 1–{NAME_MAX_CHARS} characters."
        )));
    }
    Ok(name.to_string())
}

/// A `#rrggbb` colour, [`DEFAULT_COLOR`] when none is given.
pub fn valid_color(color: Option<&str>) -> Result<String, OpError> {
    let color = color.map(str::trim).unwrap_or(DEFAULT_COLOR);
    let hex = color.len() == 7
        && color.starts_with('#')
        && color[1..].chars().all(|c| c.is_ascii_hexdigit());
    if !hex {
        return Err(OpError::Refused(
            "color must be a #rrggbb hex value, e.g. #3257e8.".to_string(),
        ));
    }
    Ok(color.to_lowercase())
}

/// The highest hourly rate, in cents: 100 000.00 an hour.
pub const RATE_MAX_CENTS: i64 = 10_000_000;

/// An hourly rate in cents, 0–[`RATE_MAX_CENTS`].
pub fn valid_rate(cents: i64) -> Result<i64, OpError> {
    if !(0..=RATE_MAX_CENTS).contains(&cents) {
        return Err(OpError::Refused(format!(
            "hourly_rate_cents must be a whole number from 0 to {RATE_MAX_CENTS}."
        )));
    }
    Ok(cents)
}

/// The caller's live workspaces, ordered as the app orders them.
pub async fn workspaces(pool: &PgPool, user: &str) -> Result<Value, OpError> {
    let rows = sqlx::query!(
        r#"SELECT id, name, archived FROM workspaces
           WHERE user_id = $1 AND deleted_at IS NULL
           ORDER BY sort_order, name"#,
        user,
    )
    .fetch_all(pool)
    .await?;
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| json!({"id": r.id, "name": r.name, "archived": r.archived != 0}))
        .collect();
    Ok(json!(list))
}

/// The workspace a new tag or client goes in: `given`, which must be a
/// live, unarchived workspace of the caller, or else the caller's only one.
pub async fn workspace_for<'e>(
    db: impl PgExecutor<'e>,
    user: &str,
    given: Option<&str>,
) -> Result<String, OpError> {
    let live = sqlx::query!(
        r#"SELECT id, archived FROM workspaces
           WHERE user_id = $1 AND deleted_at IS NULL
           ORDER BY sort_order, name"#,
        user,
    )
    .fetch_all(db)
    .await?;
    match given {
        Some(id) => {
            let found = live
                .iter()
                .find(|w| w.id == id)
                .ok_or(OpError::NotFound("workspace"))?;
            if found.archived != 0 {
                return Err(OpError::Refused(
                    "That workspace is archived; unarchive it in the app first.".to_string(),
                ));
            }
            Ok(found.id.clone())
        }
        None => {
            let open: Vec<&String> = live
                .iter()
                .filter(|w| w.archived == 0)
                .map(|w| &w.id)
                .collect();
            match open.as_slice() {
                [only] => Ok((*only).clone()),
                [] => Err(OpError::Refused(
                    "This account has no workspace yet; create one in the app first.".to_string(),
                )),
                _ => Err(OpError::Refused(
                    "This account has several workspaces: give workspace_id (an id from list_workspaces)."
                        .to_string(),
                )),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_trimmed_and_must_fit() {
        assert_eq!(valid_name("  Urgent ", "tag").unwrap(), "Urgent");
        assert_eq!(
            valid_name("  ", "tag").unwrap_err().sentence(),
            "The tag's name must be 1–200 characters."
        );
        assert!(valid_name(&"x".repeat(200), "client").is_ok());
        assert!(valid_name(&"x".repeat(201), "client").is_err());
    }

    #[test]
    fn a_colour_is_a_hex_value_or_the_first_preset() {
        assert_eq!(valid_color(None).unwrap(), DEFAULT_COLOR);
        assert_eq!(valid_color(Some("#AABBCC")).unwrap(), "#aabbcc");
        for bad in ["red", "#abc", "#abcdeg", "aabbcc1"] {
            assert!(valid_color(Some(bad)).is_err(), "{bad}");
        }
    }
}
