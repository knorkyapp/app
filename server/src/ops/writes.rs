//! The server's writes go through the apps' own write path: each is an
//! upload op applied by `apply_op` as the caller's channel's pseudo-device,
//! so the conflict rules, parent checks, the account's limits, change log
//! and cascades all hold.

use serde_json::Value;
use sqlx::PgConnection;

use super::channel::Channel;
use super::error::OpError;
use crate::apply::{apply_op, OpContext, OpResult, UploadOp};
use crate::capabilities::{enforce, store, Capabilities};
use crate::schema::Columns;

/// One tool call's writes: a client id of its own and op ids 1, 2, 3….
/// Each op runs in a savepoint, so `conn` must be inside a transaction.
///
/// Opened right after `BEGIN`, before any row lock: [`Writer::open`] reads
/// the account's capabilities and takes a limited account's lock, as the
/// apps' uploads do (`routes/upload.rs`). Two writes of one account then
/// take their locks in the same order and cannot deadlock.
pub struct Writer<'a> {
    user_id: String,
    channel: Channel,
    client_id: String,
    columns: &'a Columns,
    capabilities: Capabilities,
    next_op_id: i64,
}

impl<'a> Writer<'a> {
    /// The writer of one transaction on `conn`. Reads the account's
    /// capabilities (`default` for an account without stored ones) and takes
    /// a limited account's lock, so call it first in the transaction.
    pub async fn open(
        conn: &mut PgConnection,
        user_id: &str,
        channel: Channel,
        columns: &'a Columns,
        default: &Capabilities,
    ) -> Result<Writer<'a>, OpError> {
        let capabilities = store::load(conn, user_id, default).await?;
        enforce::lock_account(conn, user_id, &capabilities).await?;
        Ok(Writer {
            user_id: user_id.to_string(),
            channel,
            client_id: format!("{}:{}", channel.device_id(), uuid::Uuid::new_v4()),
            columns,
            capabilities,
            next_op_id: 1,
        })
    }

    /// The channel every write is made through.
    pub fn channel(&self) -> Channel {
        self.channel
    }

    /// The user every write lands with.
    pub fn user_id(&self) -> &str {
        &self.user_id
    }

    /// A `PUT` of the whole row `data` (without `id`).
    pub async fn put(
        &mut self,
        conn: &mut PgConnection,
        table: &str,
        id: &str,
        data: Value,
    ) -> Result<(), OpError> {
        self.apply(conn, "PUT", table, id, data).await
    }

    /// A `PATCH` of the fields in `data`.
    pub async fn patch(
        &mut self,
        conn: &mut PgConnection,
        table: &str,
        id: &str,
        data: Value,
    ) -> Result<(), OpError> {
        self.apply(conn, "PATCH", table, id, data).await
    }

    /// A `DELETE` of the row: gone for good on every device, as the app's
    /// own delete. What still names it is cleaned up by the cascade.
    pub async fn delete(
        &mut self,
        conn: &mut PgConnection,
        table: &str,
        id: &str,
    ) -> Result<(), OpError> {
        self.apply(conn, "DELETE", table, id, Value::Null).await
    }

    async fn apply(
        &mut self,
        conn: &mut PgConnection,
        kind: &str,
        table: &str,
        id: &str,
        data: Value,
    ) -> Result<(), OpError> {
        let op = UploadOp {
            op_id: self.next_op_id,
            op: kind.to_string(),
            table: table.to_string(),
            id: id.to_string(),
            data,
            metadata: Value::Null,
        };
        self.next_op_id += 1;
        let ctx = OpContext {
            user_id: &self.user_id,
            device_id: self.channel.device_id(),
            client_id: &self.client_id,
            columns: self.columns,
            capabilities: &self.capabilities,
        };
        match apply_op(conn, &ctx, &op).await? {
            OpResult::Applied => Ok(()),
            OpResult::Ignored(reason) | OpResult::Rejected { reason, .. } => {
                let sentence = format!("The change was not saved: {reason}.");
                if reason == enforce::NEEDS_PAID_PLAN {
                    Err(OpError::PaidPlan(sentence))
                } else {
                    Err(OpError::Refused(sentence))
                }
            }
        }
    }
}
