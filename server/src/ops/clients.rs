//! Clients: create them and change them, as the app does
//! (`src/storage/sql/clients.ts`). The account's limits and read-only
//! clients hold through the [`Writer`].

use chrono::Utc;
use serde_json::{json, Map, Value};
use sqlx::{PgConnection, PgPool};

use super::args::{CreateClient, UpdateClient};
use super::catalog::{valid_color, valid_name, valid_rate, workspace_for};
use super::channel::Channel;
use super::clock::{iso, new_id};
use super::error::OpError;
use super::writes::Writer;
use crate::capabilities::Capabilities;
use crate::schema::Columns;

/// The currency a new client gets when none is given, as in the app.
const DEFAULT_CURRENCY: &str = "EUR";

/// A currency code: three letters, upper-cased.
fn valid_currency(currency: Option<&str>) -> Result<String, OpError> {
    let code = currency.map(str::trim).unwrap_or(DEFAULT_CURRENCY);
    if code.len() != 3 || !code.chars().all(|c| c.is_ascii_alphabetic()) {
        return Err(OpError::Refused(
            "currency must be a three-letter code, e.g. EUR.".to_string(),
        ));
    }
    Ok(code.to_ascii_uppercase())
}

/// One live client of the caller as the client tools answer with it.
async fn client_json(conn: &mut PgConnection, user: &str, id: &str) -> Result<Value, OpError> {
    let row = sqlx::query!(
        r#"SELECT id, workspace_id, name, color, hourly_rate_cents, currency, archived
           FROM clients WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL"#,
        user,
        id,
    )
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(OpError::NotFound("client"))?;
    Ok(json!({"client": {
        "id": row.id, "name": row.name, "color": row.color,
        "hourly_rate_cents": row.hourly_rate_cents, "currency": row.currency,
        "workspace_id": row.workspace_id, "archived": row.archived != 0,
    }}))
}

/// A new client in a workspace.
pub async fn create(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &CreateClient,
) -> Result<Value, OpError> {
    let name = valid_name(&args.name, "client")?;
    let color = valid_color(args.color.as_deref())?;
    let rate = args.hourly_rate_cents.map(valid_rate).transpose()?;
    let currency = valid_currency(args.currency.as_deref())?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let workspace = workspace_for(&mut *tx, user, args.workspace_id.as_deref()).await?;
    let id = new_id();
    let now = iso(Utc::now());
    writer
        .put(
            &mut tx,
            "clients",
            &id,
            json!({"workspace_id": workspace, "name": name, "color": color,
                   "hourly_rate_cents": rate, "currency": currency, "archived": 0,
                   "created_at": now, "updated_at": now, "deleted_at": null}),
        )
        .await?;
    let answer = client_json(&mut tx, user, &id).await?;
    tx.commit().await?;
    Ok(answer)
}

/// The columns an update names, checked; refused when it names none.
fn client_patch(args: &UpdateClient) -> Result<Map<String, Value>, OpError> {
    let mut set = Map::new();
    if let Some(name) = &args.name {
        set.insert("name".into(), json!(valid_name(name, "client")?));
    }
    if let Some(color) = &args.color {
        set.insert("color".into(), json!(valid_color(Some(color))?));
    }
    if let Some(rate) = args.hourly_rate_cents {
        let rate = rate.map(valid_rate).transpose()?;
        set.insert("hourly_rate_cents".into(), json!(rate));
    }
    if let Some(currency) = &args.currency {
        set.insert("currency".into(), json!(valid_currency(Some(currency))?));
    }
    if let Some(archived) = args.archived {
        set.insert("archived".into(), json!(i32::from(archived)));
    }
    if set.is_empty() {
        return Err(OpError::Refused(
            "Give name, color, hourly_rate_cents, currency, archived or several.".to_string(),
        ));
    }
    Ok(set)
}

/// Changes the given fields of a live client of the caller, archived or not.
pub async fn update(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    args: &UpdateClient,
) -> Result<Value, OpError> {
    let mut set = client_patch(args)?;
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    // refused as not found before any write, also for another user's id
    client_json(&mut tx, user, &args.client_id).await?;
    set.insert("updated_at".into(), json!(iso(Utc::now())));
    writer
        .patch(&mut tx, "clients", &args.client_id, Value::Object(set))
        .await?;
    let answer = client_json(&mut tx, user, &args.client_id).await?;
    tx.commit().await?;
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_currency_is_three_letters_upper_cased() {
        assert_eq!(valid_currency(None).unwrap(), "EUR");
        assert_eq!(valid_currency(Some(" usd ")).unwrap(), "USD");
        assert!(valid_currency(Some("EURO")).is_err());
        assert!(valid_currency(Some("E1R")).is_err());
    }

    #[test]
    fn an_update_naming_nothing_is_refused() {
        let nothing = UpdateClient {
            client_id: "c1".into(),
            name: None,
            color: None,
            hourly_rate_cents: None,
            currency: None,
            archived: None,
        };
        assert!(client_patch(&nothing).is_err());
    }

    #[test]
    fn a_null_rate_clears_it_and_archiving_is_a_flag() {
        let update = UpdateClient {
            client_id: "c1".into(),
            name: None,
            color: None,
            hourly_rate_cents: Some(None),
            currency: None,
            archived: Some(true),
        };
        let set = client_patch(&update).unwrap();
        assert_eq!(set["hourly_rate_cents"], Value::Null);
        assert_eq!(set["archived"], 1);
    }
}
