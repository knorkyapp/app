//! The banker: the server is the owning device of the timers an AI
//! assistant or a REST call started, so it banks them every [`BEAT`] whether or not any app is open,
//! exactly as an owning app's heartbeat does. One transaction per user,
//! with the user's running set locked; the patches are heartbeat-only, so
//! the change log skips them. Two API instances overlapping during a deploy
//! are harmless: the row locks serialize them and each banks from the
//! stored row.

use std::fmt;
use std::time::Duration;

use chrono::{DateTime, Utc};
use sqlx::PgPool;

use super::channel::Channel;
use super::error::OpError;
use super::leases;
use super::timers::{bank_own, lock_running};
use super::writes::Writer;
use crate::capabilities::Capabilities;
use crate::schema::Columns;

/// How often the banker banks, as the apps' heartbeat does.
pub const BEAT: Duration = Duration::from_secs(15);

/// Why one user's beat was not banked. The banker has no AI to answer, so
/// it keeps the cause for its log rather than a [`OpError`] sentence.
#[derive(Debug)]
pub enum BankError {
    /// The database failed.
    Database(sqlx::Error),
    /// `apply_op` did not apply a bank, with its reason.
    NotApplied(String),
}

impl fmt::Display for BankError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BankError::Database(err) => write!(f, "database: {err}"),
            BankError::NotApplied(reason) => write!(f, "not applied: {reason}"),
        }
    }
}

impl std::error::Error for BankError {}

impl From<sqlx::Error> for BankError {
    fn from(err: sqlx::Error) -> Self {
        BankError::Database(err)
    }
}

impl From<OpError> for BankError {
    fn from(err: OpError) -> Self {
        match err {
            OpError::Database(err) => BankError::Database(err),
            other => BankError::NotApplied(other.sentence()),
        }
    }
}

/// Banks every user who has a running entry a channel owns, per channel,
/// as of `now`. One user's failure is logged and does not stop the others. The
/// number of users banked.
pub async fn beat(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    now: DateTime<Utc>,
) -> Result<usize, sqlx::Error> {
    let mut banked = 0;
    for channel in Channel::ALL {
        let users = sqlx::query_scalar!(
            "SELECT DISTINCT user_id FROM time_entries \
             WHERE owner_device_id = $1 AND end_time IS NULL AND deleted_at IS NULL",
            channel.device_id()
        )
        .fetch_all(pool)
        .await?;
        for user in users {
            match bank_user(pool, columns, default, &user, channel, now).await {
                Ok(()) => banked += 1,
                // One user's failure must not stop the others, or the server.
                Err(err) => {
                    tracing::warn!(user = %user, error = %err, "banker: could not bank this beat")
                }
            }
        }
    }
    Ok(banked)
}

/// Banks `user`'s running entries `channel` owns up to `now` at the share
/// of the user's running timers, in one transaction with the running set
/// locked. A user with none commits an empty transaction.
pub async fn bank_user(
    pool: &PgPool,
    columns: &Columns,
    default: &Capabilities,
    user: &str,
    channel: Channel,
    now: DateTime<Utc>,
) -> Result<(), BankError> {
    let mut tx = pool.begin().await?;
    let mut writer = Writer::open(&mut tx, user, channel, columns, default).await?;
    let running = lock_running(&mut tx, user).await?;
    bank_own(&mut tx, &mut writer, &running, now).await?;
    tx.commit().await?;
    Ok(())
}

/// Runs [`beat`] every [`BEAT`] for as long as the server runs, and ends the
/// timers whose starter fell silent ([`leases`]). A slow beat delays the next
/// one rather than bunching the missed ones up.
///
/// While the server was away nobody could say that a timer is still in use, so
/// the first minutes after a start end none.
pub async fn run(
    pool: PgPool,
    columns: std::sync::Arc<Columns>,
    default: std::sync::Arc<Capabilities>,
) {
    let mut tick = tokio::time::interval(BEAT);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let heard_everyone = super::clock::now() + chrono::Duration::minutes(leases::SILENCE_MINUTES);
    loop {
        tick.tick().await;
        let now = super::clock::now();
        if let Err(err) = beat(&pool, &columns, &default, now).await {
            tracing::warn!(error = %err, "banker: could not find the users to bank");
        }
        if now < heard_everyone {
            continue;
        }
        if let Err(err) = leases::end_silent(&pool, &columns, &default, now).await {
            tracing::warn!(error = %err, "leases: could not find the silent timers");
        }
    }
}
