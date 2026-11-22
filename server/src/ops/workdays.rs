//! `set_working_day`: switches a day in or out of the month plan, and sets
//! or takes away its own time, as the app's `setWorkingDay`
//! (`src/storage/sql/workingDays.ts`) does. A day that has rows keeps them
//! (every live row that differs is patched), so switching back and forth
//! writes no new rows; a day without one gets one.

use chrono::{Datelike, Weekday};
use serde_json::{json, Value};
use sqlx::PgPool;

use super::channel::Channel;
use super::clock::{self, iso, new_id};
use super::error::OpError;
use super::totals::{date, refused};
use super::writes::Writer;
use crate::capabilities::Capabilities;
use crate::schema::Columns;

/// The longest own time a day can have: the whole day.
const MAX_MINUTES: i64 = 24 * 60;

#[allow(clippy::too_many_arguments)]
pub async fn set(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    day: &str,
    working: bool,
    minutes: Option<i64>,
) -> Result<Value, OpError> {
    let parsed = date("date", day)?;
    if let Some(m) = minutes {
        if !working {
            return Err(refused(
                "minutes needs working: true; a day off has no own time.",
            ));
        }
        if !(1..=MAX_MINUTES).contains(&m) {
            return Err(refused("minutes must be a whole number from 1 to 1440."));
        }
    }
    let day = parsed.to_string();
    let flag = i64::from(working);
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let rows = sqlx::query!(
        "SELECT id, working, minutes FROM working_days
         WHERE user_id = $1 AND day = $2 AND deleted_at IS NULL
         ORDER BY updated_at DESC, id DESC
         FOR UPDATE",
        user,
        day,
    )
    .fetch_all(&mut *tx)
    .await?;
    // a day without a row is what its weekday makes it, with no own time
    let was = rows.first().map_or_else(
        || {
            (
                !matches!(parsed.weekday(), Weekday::Sat | Weekday::Sun),
                None,
            )
        },
        |r| (r.working != 0, r.minutes),
    );
    let stamp = iso(clock::now());
    if rows.is_empty() {
        let data = json!({"day": day, "working": flag, "minutes": minutes,
                          "created_at": stamp, "updated_at": stamp, "deleted_at": null});
        writer.put(&mut tx, "working_days", &new_id(), data).await?;
    } else {
        // only the rows that differ: an unchanged row would still sync
        for row in rows
            .iter()
            .filter(|r| r.working != flag || r.minutes != minutes)
        {
            let data = json!({"working": flag, "minutes": minutes, "updated_at": stamp});
            writer.patch(&mut tx, "working_days", &row.id, data).await?;
        }
    }
    tx.commit().await?;
    Ok(json!({
        "date": day,
        "working": working,
        "minutes": minutes,
        "changed": was != (working, minutes),
    }))
}
