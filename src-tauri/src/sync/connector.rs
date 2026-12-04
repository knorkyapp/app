//! The PowerSync connector: where the SDK gets its tokens
//! ([`SyncAuthenticator`]), and how the upload queue reaches the knorky API
//! ([`SyncConnector`]).
//!
//! The SDK takes the service's address once, when it connects; the API
//! hands it out with every token. The controller connects with the address
//! it last saw (or, before it has seen one, the API's own address as a stand-in).
//! A token that names another address is not handed to the SDK, so nothing
//! is sent to the old one: the authenticator reports the new address
//! ([`Moved`]) and the controller connects again with it.
//!
//! `upload_data` takes one local transaction off the queue, sends it in
//! chunks of at most [`MAX_OPS`], and completes it only once **every** chunk
//! has a per-operation answer:
//!
//! - A retryable failure (network, `5xx`, `429`, a `401` that survived its
//!   one refresh) returns `Err` with nothing completed; the SDK calls again
//!   later and every chunk is sent again. That is safe: the API dedupes on
//!   `(client, opId)`.
//! - A request refused as too large (`413`) is split until it fits; a
//!   single op that still does not fit is refused on its own. Any other
//!   refusal of the request as a whole (a `400`) is this client's defect:
//!   `Err`, nothing completed.
//! - `426` pauses sync for this protocol version (the `paused` callback),
//!   then returns `Err`.
//! - A permanently refused operation is recorded in `sync_rejections` —
//!   with a snapshot of its local row — **before** the transaction is
//!   completed. Completing lets the next checkpoint revert the refused
//!   change locally; after that the snapshot could no longer be taken.
//!
//! Each start builds a new authenticator and connector for its [`Turn`]; the
//! SDK drops them on `disconnect()`. Both refuse once that turn has ended (see
//! [`Turns`]).

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

use async_trait::async_trait;
use powersync::error::PowerSyncError;
use powersync::{Authenticator, CrudEntry, MutationUploader, PowerSyncDatabase};

use super::diagnostics::CredentialsLog;
use super::http::{Api, ApiError, OpResult, UploadOp, PROTOCOL};
use super::rejections::{self, op_name};

/// The most operations one upload request carries — the API's own limit.
pub const MAX_OPS: usize = 500;

/// The most bytes one upload request's serialized body carries. The API's
/// own body limit is 4 MiB, but a request pushing close to it can fail on
/// some networks as a connection reset rather than a clean `413` — that
/// surfaces as `ApiError::Retryable`, which `send_all`'s size-based split
/// below never sees (it isn't a `413`), so the same oversized chunk would be
/// retried forever. Splitting proactively, by body size and not just op
/// count, keeps every request well inside the API's limit before it is ever
/// sent.
const MAX_CHUNK_BYTES: usize = 1024 * 1024;

const SAVEPOINT: &str = "sync_rejections";

/// Called with the protocol version the API refused (`426`).
pub type Paused = Arc<dyn Fn(u32) + Send + Sync>;

/// Called with the service address a token named, when it is not the one
/// the SDK was connected with.
pub type Moved = Arc<dyn Fn(String) + Send + Sync>;

/// The controller's turns: each start of sync is one. Every halt and every
/// pause ends the current turn the moment it begins — before the SDK has
/// disconnected, which takes a moment in which it may still call the
/// connector, and before anything else the halt waits for. So nothing new
/// goes out once a halt has begun: not a queue that belongs to the account
/// just signed out, nor an edit a resync is about to set aside.
///
/// A pause ends the turn from inside an upload, outside the controller's
/// lock, so a start can race it and connect after it; its connector belongs
/// to the turn the pause ended and refuses too.
#[derive(Default)]
pub struct Turns(AtomicU64);

impl Turns {
    pub fn end(&self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

/// The turn one connector belongs to.
#[derive(Clone)]
pub struct Turn {
    turns: Arc<Turns>,
    mine: u64,
}

impl Turn {
    /// The current turn. Taken before the start checks whether sync is
    /// paused, so a pause in between ends it.
    pub fn begin(turns: &Arc<Turns>) -> Self {
        Self {
            turns: turns.clone(),
            mine: turns.0.load(Ordering::SeqCst),
        }
    }

    fn is_over(&self) -> bool {
        self.turns.0.load(Ordering::SeqCst) != self.mine
    }
}

pub struct SyncConnector {
    pub db: PowerSyncDatabase,
    pub api: Arc<Api>,
    pub turn: Turn,
    /// Called with [`PROTOCOL`] when the API refuses it (`426`). The
    /// controller persists the pause and disconnects.
    pub paused: Paused,
}

/// Hands the SDK a fresh PowerSync token each time it asks, as before the
/// SDK split its connector: nothing is cached.
pub struct SyncAuthenticator {
    pub api: Arc<Api>,
    pub turn: Turn,
    /// The service address the SDK was connected with.
    pub endpoint: String,
    /// Called once, with the address, if a token names another one.
    pub moved: Moved,
    /// Notes the service address of each token fetch, for the sync details.
    pub credentials: Arc<CredentialsLog>,
    /// Whether [`Self::moved`] was called: the SDK may ask again before the
    /// controller has connected anew.
    reported: AtomicBool,
}

impl SyncAuthenticator {
    pub fn new(
        api: Arc<Api>,
        turn: Turn,
        endpoint: String,
        moved: Moved,
        credentials: Arc<CredentialsLog>,
    ) -> Self {
        Self {
            api,
            turn,
            endpoint,
            moved,
            credentials,
            reported: AtomicBool::new(false),
        }
    }
}

/// One refused operation: its index in the transaction, code and reason.
type Refusal = (usize, u16, String);

fn upload_error(message: impl Into<String>) -> PowerSyncError {
    PowerSyncError::upload_error(std::io::Error::other(message.into()))
}

/// `api`, or the error every call returns once `turn` has ended: nothing is
/// sent, nothing is read from the queue.
fn live<'a>(turn: &Turn, api: &'a Api) -> Result<&'a Api, PowerSyncError> {
    if turn.is_over() {
        return Err(upload_error("sync is halted on this device"));
    }
    Ok(api)
}

impl SyncConnector {
    fn api(&self) -> Result<&Api, PowerSyncError> {
        live(&self.turn, &self.api)
    }
}

/// `ops`'s serialized size in bytes — an approximation of the request body
/// `Api::upload` actually sends (it wraps `ops` in `{"ops": …}`, a fixed ten
/// or so bytes this ignores), close enough for a megabyte-scale cap. `0` if
/// serializing somehow fails, which never splits a chunk that couldn't be
/// serialized in the first place — the send below will fail on it the same
/// way regardless of chunk size.
fn serialized_len(ops: &[UploadOp]) -> usize {
    serde_json::to_vec(ops)
        .map(|bytes| bytes.len())
        .unwrap_or(0)
}

impl UploadOp {
    fn from_entry(entry: &CrudEntry) -> Self {
        Self {
            op_id: entry.client_id,
            op: op_name(&entry.update_type).to_string(),
            table: entry.table.clone(),
            id: entry.id.clone(),
            data: entry.data.clone(),
            metadata: entry.metadata.clone(),
        }
    }
}

impl SyncConnector {
    async fn client_id(&self) -> Result<String, PowerSyncError> {
        let reader = self.db.reader().await?;
        let id = reader.query_row("SELECT powersync_client_id()", [], |r| r.get(0))?;
        Ok(id)
    }

    /// Sends every chunk and collects the refusals. `Err` when any chunk
    /// could not be answered, in which case nothing may be completed.
    ///
    /// Each chunk is capped by op count (`MAX_OPS`) and, before it is ever
    /// sent, by its serialized size (`MAX_CHUNK_BYTES`) — a chunk over
    /// either is split in half and each half tried on its own, down to a
    /// single op. A request refused as too large (`413` — typically a
    /// reverse proxy's body limit, below both of ours) is split the same
    /// way. Only a single op still too large after every split is refused,
    /// and only that op.
    async fn send_all(
        &self,
        api: &Api,
        client_id: &str,
        ops: &[UploadOp],
    ) -> Result<Vec<Refusal>, PowerSyncError> {
        // (offset, length) of each request still to send, in op order.
        let mut pending: VecDeque<(usize, usize)> = (0..ops.len())
            .step_by(MAX_OPS)
            .map(|offset| (offset, MAX_OPS.min(ops.len() - offset)))
            .collect();
        let mut refused = Vec::new();
        while let Some((offset, len)) = pending.pop_front() {
            if len > 1 && serialized_len(&ops[offset..offset + len]) > MAX_CHUNK_BYTES {
                let half = len / 2;
                pending.push_front((offset + half, len - half));
                pending.push_front((offset, half));
                continue;
            }
            match api.upload(client_id, &ops[offset..offset + len]).await {
                Ok(results) => {
                    for (index, result) in results.into_iter().enumerate() {
                        if let OpResult::Rejected { code, reason } = result {
                            refused.push((offset + index, code, reason));
                        }
                    }
                }
                Err(ApiError::Refused(413, message)) if len > 1 => {
                    let half = len / 2;
                    pending.push_front((offset + half, len - half));
                    pending.push_front((offset, half));
                    log::info!("sync: an upload of {len} operations was too large ({message}); splitting it");
                }
                Err(ApiError::Refused(413, message)) => {
                    refused.push((offset, 413, format!("too large to upload: {message}")));
                }
                Err(ApiError::UpgradeRequired) => {
                    (self.paused)(PROTOCOL);
                    return Err(PowerSyncError::upload_error(ApiError::UpgradeRequired));
                }
                // Retryable, Unauthorized, and every other refusal of the
                // request as a whole. A `400` for a missing header or a
                // malformed body is this client's defect, not the user's
                // edits': keep them, and let the error show through the
                // SDK's upload error.
                Err(err) => return Err(PowerSyncError::upload_error(err)),
            }
        }
        Ok(refused)
    }

    /// Writes the refusals to `sync_rejections` and takes refused conflicting
    /// inserts off the device ([`rejections::withdraw_conflicts`]), all or
    /// nothing.
    async fn record(&self, crud: &[CrudEntry], refused: &[Refusal]) -> Result<(), PowerSyncError> {
        let rows: Vec<(&CrudEntry, u16, String)> = refused
            .iter()
            .map(|(index, code, reason)| (&crud[*index], *code, reason.clone()))
            .collect();
        let writer = self.db.writer().await?;
        crate::db::with_savepoint(&writer, SAVEPOINT, || {
            rejections::record(&writer, &rows)?;
            rejections::withdraw_conflicts(&writer, &rows)
        })
        .map_err(upload_error)
    }
}

#[async_trait]
impl Authenticator for SyncAuthenticator {
    async fn resolve_credentials(&self) -> Result<Arc<String>, PowerSyncError> {
        let fresh = live(&self.turn, &self.api)?
            .powersync_token()
            .await
            .map_err(PowerSyncError::upload_error)?;
        self.credentials.note(&fresh.endpoint);
        if fresh.endpoint != self.endpoint {
            if !self.reported.swap(true, Ordering::SeqCst) {
                (self.moved)(fresh.endpoint);
            }
            return Err(upload_error(
                "the sync service has another address: connecting to it",
            ));
        }
        Ok(Arc::new(fresh.token))
    }
}

#[async_trait]
impl MutationUploader for SyncConnector {
    async fn upload(&self) -> Result<(), PowerSyncError> {
        self.upload_data().await
    }
}

impl SyncConnector {
    /// One local transaction off the queue, as the module comment says.
    pub async fn upload_data(&self) -> Result<(), PowerSyncError> {
        // Refused before the queue is even read: nothing is sent or completed.
        let api = self.api()?;
        let Some(tx) = self.db.next_crud_transaction().await? else {
            return Ok(());
        };
        let client_id = self.client_id().await?;
        let ops: Vec<UploadOp> = tx.crud.iter().map(UploadOp::from_entry).collect();

        let refused = self.send_all(api, &client_id, &ops).await?;
        if !refused.is_empty() {
            // Before `complete()`: see the module comment.
            self.record(&tx.crud, &refused).await?;
        }
        tx.complete().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{self, Opened};
    use crate::sync::test_support::{self, FakeTokens, MockApi, Reply};
    use crate::sync::triggers;
    use rusqlite::{params, Connection};
    use serde_json::{json, Value};
    use std::sync::Mutex;

    struct Harness {
        _dir: tempfile::TempDir,
        opened: Opened,
        mock: MockApi,
        tokens: Arc<FakeTokens>,
        paused: Arc<Mutex<Vec<u32>>>,
        turns: Arc<Turns>,
        connector: SyncConnector,
        authenticator: SyncAuthenticator,
        /// Every address the authenticator reported as moved.
        moved: Arc<Mutex<Vec<String>>>,
    }

    /// The service address the harness's SDK is connected with.
    const ENDPOINT: &str = "http://127.0.0.1:8090";

    /// A real database over a temp file with triggers installed and an empty
    /// queue, and a connector pointed at a mock API answering from `script`.
    async fn harness(script: Vec<Reply>) -> Harness {
        harness_with(MockApi::start(script)).await
    }

    async fn harness_with(mock: MockApi) -> Harness {
        let dir = tempfile::tempdir().unwrap();
        let opened = db::open(dir.path().join("z.db")).await.unwrap();
        {
            let conn = opened.db.writer().await.unwrap();
            triggers::install(&conn).unwrap();
            conn.execute("DELETE FROM ps_crud", []).unwrap();
        }
        let tokens = Arc::new(FakeTokens::new());
        let api = Arc::new(
            Api::new(
                mock.base.clone(),
                reqwest::Client::new(),
                tokens.clone(),
                "device-1",
            )
            .unwrap(),
        );
        let paused = Arc::new(Mutex::new(Vec::new()));
        let seen = paused.clone();
        let turns = Arc::new(Turns::default());
        let moved = Arc::new(Mutex::new(Vec::new()));
        let reported = moved.clone();
        let authenticator = SyncAuthenticator::new(
            api.clone(),
            Turn::begin(&turns),
            ENDPOINT.to_string(),
            Arc::new(move |endpoint| reported.lock().unwrap().push(endpoint)),
            Arc::default(),
        );
        let connector = SyncConnector {
            db: opened.db.clone(),
            api,
            turn: Turn::begin(&turns),
            paused: Arc::new(move |protocol| seen.lock().unwrap().push(protocol)),
        };
        Harness {
            _dir: dir,
            opened,
            mock,
            tokens,
            paused,
            turns,
            connector,
            authenticator,
            moved,
        }
    }

    impl Harness {
        async fn write<T>(&self, f: impl FnOnce(&Connection) -> T) -> T {
            let conn = self.opened.db.writer().await.unwrap();
            f(&conn)
        }

        async fn queue(&self) -> Vec<i64> {
            self.write(|c| {
                let mut stmt = c.prepare("SELECT id FROM ps_crud ORDER BY id").unwrap();
                let ids = stmt.query_map([], |r| r.get(0)).unwrap();
                ids.collect::<Result<Vec<i64>, _>>().unwrap()
            })
            .await
        }

        async fn rejections(&self) -> Vec<rejections::Rejection> {
            self.write(|c| rejections::list(c, true).unwrap()).await
        }

        fn paused(&self) -> Vec<u32> {
            self.paused.lock().unwrap().clone()
        }
    }

    fn insert_workspace(conn: &Connection, id: &str, name: &str) {
        conn.execute(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at) \
             VALUES (?1, ?2, '#000000', 't0', 't0')",
            params![id, name],
        )
        .unwrap();
    }

    fn rename(conn: &Connection, id: &str, name: &str) {
        conn.execute(
            "UPDATE workspaces SET name = ?2 WHERE id = ?1",
            params![id, name],
        )
        .unwrap();
    }

    /// Three workspaces that exist before sync, then one local transaction
    /// renaming all three: three `PATCH`es in one CRUD transaction.
    async fn three_renames(h: &Harness) {
        h.write(|c| {
            triggers::remove(c).unwrap();
            for id in ["w1", "w2", "w3"] {
                insert_workspace(c, id, "server name");
            }
            triggers::install(c).unwrap();
            c.execute_batch("BEGIN").unwrap();
            rename(c, "w1", "first edit");
            rename(c, "w2", "rejected edit");
            rename(c, "w3", "third edit");
            c.execute_batch("COMMIT").unwrap();
        })
        .await;
        assert_eq!(h.queue().await.len(), 3);
    }

    /// Stands in for what the next checkpoint does once a batch is complete:
    /// the server never took the refused edit, so the row goes back to the
    /// server's value. Fires when `complete()` deletes the batch's last queue
    /// entry; the revert's own queue entry is dropped so it does not pose as
    /// an upload.
    async fn revert_on_complete(h: &Harness, id: &str, server_value: &str) {
        let last = *h.queue().await.last().unwrap();
        h.write(|c| {
            c.execute_batch(&format!(
                "CREATE TEMP TRIGGER simulate_checkpoint AFTER DELETE ON ps_crud \
                 WHEN OLD.id = {last} BEGIN \
                   UPDATE workspaces SET name = '{server_value}' WHERE id = '{id}'; \
                   DELETE FROM ps_crud WHERE id > OLD.id; \
                 END;"
            ))
            .unwrap();
        })
        .await;
    }

    fn name_in(local_row: &Option<String>) -> Value {
        let row: Value = serde_json::from_str(local_row.as_deref().expect("a snapshot")).unwrap();
        row["name"].clone()
    }

    #[tokio::test]
    async fn all_ops_applied_empties_the_queue_and_records_nothing() {
        let h = harness(vec![Reply::ApplyAll]).await;
        three_renames(&h).await;

        h.connector.upload_data().await.unwrap();

        assert!(h.queue().await.is_empty());
        assert!(h.rejections().await.is_empty());
        assert_eq!(h.mock.uploads().len(), 1);
    }

    #[tokio::test]
    async fn an_empty_queue_sends_nothing() {
        let h = harness(vec![]).await;
        h.connector.upload_data().await.unwrap();
        assert!(h.mock.requests().is_empty());
    }

    #[tokio::test]
    async fn a_rejected_op_is_recorded_with_the_row_as_it_was_before_completion() {
        let h = harness(vec![Reply::Reject(vec![(
            1,
            400,
            "name failed validation",
        )])])
        .await;
        three_renames(&h).await;
        revert_on_complete(&h, "w2", "server name").await;

        h.connector.upload_data().await.unwrap();

        assert!(h.queue().await.is_empty());
        // The simulated checkpoint did run: the edit is gone from the table.
        let now = h
            .write(|c| {
                c.query_row("SELECT name FROM workspaces WHERE id = 'w2'", [], |r| {
                    r.get::<_, String>(0)
                })
                .unwrap()
            })
            .await;
        assert_eq!(now, "server name");

        let rejections = h.rejections().await;
        assert_eq!(rejections.len(), 1);
        let r = &rejections[0];
        assert_eq!(r.table_name, "workspaces");
        assert_eq!(r.row_id, "w2");
        assert_eq!(r.op, "PATCH");
        assert_eq!(r.code, 400);
        assert_eq!(r.reason, "name failed validation");
        let data: Value = serde_json::from_str(r.data.as_deref().unwrap()).unwrap();
        assert_eq!(data["name"], json!("rejected edit"));
        // Taken before completion, so it still holds the refused edit.
        assert_eq!(name_in(&r.local_row), json!("rejected edit"));
        assert_eq!(r.dismissed_at, None);
    }

    #[tokio::test]
    async fn ignored_ops_are_completed_without_a_record() {
        let h = harness(vec![Reply::json(
            200,
            json!({ "results": [
                { "status": "applied" },
                { "status": "ignored", "reason": "no such row" },
                { "status": "applied" },
            ]}),
        )])
        .await;
        three_renames(&h).await;

        h.connector.upload_data().await.unwrap();

        assert!(h.queue().await.is_empty());
        assert!(h.rejections().await.is_empty());
    }

    #[tokio::test]
    async fn a_503_keeps_the_queue_and_records_nothing() {
        let h = harness(vec![Reply::json(
            503,
            json!({ "error": "sign-in server unreachable" }),
        )])
        .await;
        three_renames(&h).await;
        let before = h.queue().await;

        assert!(h.connector.upload_data().await.is_err());

        assert_eq!(h.queue().await, before);
        assert!(h.rejections().await.is_empty());
        assert!(h.paused().is_empty());
    }

    #[tokio::test]
    async fn a_426_pauses_for_the_current_protocol_and_keeps_the_queue() {
        let h = harness(vec![Reply::json(
            426,
            json!({ "error": "unsupported sync protocol; update the app" }),
        )])
        .await;
        three_renames(&h).await;
        let before = h.queue().await;

        assert!(h.connector.upload_data().await.is_err());

        assert_eq!(h.paused(), vec![PROTOCOL]);
        assert_eq!(h.queue().await, before);
        assert!(h.rejections().await.is_empty());
    }

    #[tokio::test]
    async fn a_401_then_success_refreshes_the_token_exactly_once() {
        let h = harness(vec![
            Reply::json(401, json!({ "error": "invalid token" })),
            Reply::ApplyAll,
        ])
        .await;
        three_renames(&h).await;

        h.connector.upload_data().await.unwrap();

        assert_eq!(h.tokens.forced_count(), 1);
        assert_eq!(h.tokens.rejected(), vec![Some("token-1".to_string())]);
        let uploads = h.mock.uploads();
        assert_eq!(uploads.len(), 2);
        assert_eq!(uploads[1].header("authorization"), Some("Bearer token-2"));
        assert!(h.queue().await.is_empty());
    }

    #[tokio::test]
    async fn a_401_twice_keeps_the_queue() {
        let h = harness(vec![
            Reply::json(401, json!({ "error": "invalid token" })),
            Reply::json(401, json!({ "error": "invalid token" })),
        ])
        .await;
        three_renames(&h).await;
        let before = h.queue().await;

        assert!(h.connector.upload_data().await.is_err());

        assert_eq!(h.tokens.forced_count(), 1);
        assert_eq!(h.queue().await, before);
        assert!(h.rejections().await.is_empty());
    }

    #[tokio::test]
    async fn a_400_on_the_whole_request_keeps_the_queue_and_records_nothing() {
        let h = harness(vec![Reply::json(
            400,
            json!({ "error": "missing X-Sync-Device or X-Sync-Client header" }),
        )])
        .await;
        three_renames(&h).await;
        let before = h.queue().await;

        let err = h
            .connector
            .upload_data()
            .await
            .expect_err("a 400 must not complete");

        assert!(err.to_string().contains("missing X-Sync-Device"), "{err}");
        assert_eq!(h.queue().await, before);
        assert!(h.rejections().await.is_empty());
    }

    /// Five renames in one transaction.
    async fn five_renames(h: &Harness) {
        h.write(|c| {
            triggers::remove(c).unwrap();
            for i in 1..=5 {
                insert_workspace(c, &format!("w{i}"), "server name");
            }
            triggers::install(c).unwrap();
            c.execute("UPDATE workspaces SET name = 'edited'", [])
                .unwrap();
        })
        .await;
        assert_eq!(h.queue().await.len(), 5);
    }

    fn too_large() -> (u16, String) {
        (
            413,
            json!({ "error": "request body too large" }).to_string(),
        )
    }

    #[tokio::test]
    async fn a_413_splits_the_request_until_it_fits() {
        // A proxy that lets at most two ops through per request.
        let h = harness_with(MockApi::start_with(|request| {
            if request.op_ids().len() > 2 {
                too_large()
            } else {
                (200, test_support::apply_all(request))
            }
        }))
        .await;
        five_renames(&h).await;
        let queued = h.queue().await;

        h.connector.upload_data().await.unwrap();

        // [5] -> [2] + [3]; [2] fits; [3] -> [1] + [2], both fit.
        let sizes: Vec<usize> = h.mock.uploads().iter().map(|u| u.op_ids().len()).collect();
        assert_eq!(sizes, vec![5, 2, 3, 1, 2]);
        let applied: Vec<i64> = h
            .mock
            .uploads()
            .iter()
            .filter(|u| u.op_ids().len() <= 2)
            .flat_map(|u| u.op_ids())
            .collect();
        assert_eq!(applied, queued, "every op applied once, in order");
        assert!(h.queue().await.is_empty());
        assert!(h.rejections().await.is_empty());
    }

    #[tokio::test]
    async fn a_single_op_still_too_large_is_rejected_alone() {
        let poisoned = Arc::new(Mutex::new(None::<i64>));
        let target = poisoned.clone();
        let h = harness_with(MockApi::start_with(move |request| {
            let target = target.lock().unwrap().expect("set before uploading");
            if request.op_ids().contains(&target) {
                too_large()
            } else {
                (200, test_support::apply_all(request))
            }
        }))
        .await;
        five_renames(&h).await;
        let queued = h.queue().await;
        *poisoned.lock().unwrap() = Some(queued[3]);

        h.connector.upload_data().await.unwrap();

        assert!(h.queue().await.is_empty());
        let rejections = h.rejections().await;
        assert_eq!(rejections.len(), 1);
        assert_eq!(rejections[0].row_id, "w4");
        assert_eq!(rejections[0].code, 413);
        let applied: Vec<i64> = h
            .mock
            .uploads()
            .iter()
            .filter(|u| !u.op_ids().contains(&queued[3]))
            .flat_map(|u| u.op_ids())
            .collect();
        assert_eq!(applied, vec![queued[0], queued[1], queued[2], queued[4]]);
    }

    #[tokio::test]
    async fn a_backfill_put_carries_its_metadata_to_the_api() {
        let h = harness(vec![Reply::ApplyAll]).await;
        h.write(|c| {
            triggers::remove(c).unwrap();
            insert_workspace(c, "w1", "Kunde A");
            triggers::install(c).unwrap();
            // The first-sign-in back-fill: one PUT per row, marked 'backfill'.
            crate::sync::backfill::queue_backfill(c).unwrap();
        })
        .await;
        assert_eq!(h.queue().await.len(), 1);

        h.connector.upload_data().await.unwrap();

        let body = h.mock.uploads()[0].body_json();
        assert_eq!(body["ops"][0]["op"], "PUT");
        assert_eq!(body["ops"][0]["id"], "w1");
        assert_eq!(body["ops"][0]["metadata"], "backfill");
        assert_eq!(body["ops"][0]["data"]["name"], "Kunde A");
        assert!(h.queue().await.is_empty());
    }

    #[tokio::test]
    async fn another_refusal_of_the_whole_request_keeps_the_queue() {
        let h = harness(vec![Reply::raw(404, "not found")]).await;
        three_renames(&h).await;
        let before = h.queue().await;

        assert!(h.connector.upload_data().await.is_err());

        assert_eq!(h.queue().await, before);
        assert!(h.rejections().await.is_empty());
    }

    #[tokio::test]
    async fn the_upload_carries_the_protocol_device_client_and_bearer_token() {
        let h = harness(vec![Reply::ApplyAll]).await;
        three_renames(&h).await;
        let queued = h.queue().await;
        let client_id: String = h
            .write(|c| {
                c.query_row("SELECT powersync_client_id()", [], |r| r.get(0))
                    .unwrap()
            })
            .await;

        h.connector.upload_data().await.unwrap();

        let request = &h.mock.uploads()[0];
        assert_eq!(
            request.header("x-sync-protocol"),
            Some(PROTOCOL.to_string().as_str())
        );
        assert_eq!(request.header("x-sync-device"), Some("device-1"));
        assert_eq!(request.header("x-sync-client"), Some(client_id.as_str()));
        assert_eq!(request.header("authorization"), Some("Bearer token-1"));
        assert_eq!(request.op_ids(), queued);
        let body = request.body_json();
        assert_eq!(body["ops"][1]["op"], "PATCH");
        assert_eq!(body["ops"][1]["table"], "workspaces");
        assert_eq!(body["ops"][1]["id"], "w2");
        assert_eq!(body["ops"][1]["data"]["name"], "rejected edit");
        assert_eq!(body["ops"][1]["metadata"], Value::Null);
    }

    /// 1,200 workspaces that exist before sync, then one `UPDATE` touching
    /// all of them: 1,200 `PATCH`es in a single CRUD transaction.
    async fn bulk_update(h: &Harness) {
        h.write(|c| {
            triggers::remove(c).unwrap();
            c.execute_batch("BEGIN").unwrap();
            for i in 0..1200 {
                insert_workspace(c, &format!("w{i:04}"), "before");
            }
            c.execute_batch("COMMIT").unwrap();
            triggers::install(c).unwrap();
            c.execute("UPDATE workspaces SET name = 'after'", [])
                .unwrap();
        })
        .await;
        assert_eq!(h.queue().await.len(), 1200);
    }

    /// Twenty renames in one transaction, each carrying a ~200 KB `name` —
    /// 20 ops is nowhere near `MAX_OPS`, but their combined size is well
    /// over `MAX_CHUNK_BYTES`.
    async fn twenty_large_renames(h: &Harness) {
        let big = "x".repeat(200 * 1024);
        h.write(|c| {
            triggers::remove(c).unwrap();
            for i in 0..20 {
                insert_workspace(c, &format!("w{i:02}"), "server name");
            }
            triggers::install(c).unwrap();
            c.execute_batch("BEGIN").unwrap();
            for i in 0..20 {
                rename(c, &format!("w{i:02}"), &big);
            }
            c.execute_batch("COMMIT").unwrap();
        })
        .await;
        assert_eq!(h.queue().await.len(), 20);
    }

    #[tokio::test]
    async fn large_ops_are_chunked_by_body_size_not_just_op_count() {
        let sizes = Arc::new(Mutex::new(Vec::new()));
        let seen = sizes.clone();
        let h = harness_with(MockApi::start_with(move |request| {
            seen.lock().unwrap().push(request.body.len());
            (200, test_support::apply_all(request))
        }))
        .await;
        twenty_large_renames(&h).await;
        let queued = h.queue().await;

        h.connector.upload_data().await.unwrap();

        let sizes = sizes.lock().unwrap().clone();
        assert!(
            sizes.len() > 1,
            "20 ops of ~200 KB each must not fit in one request: {sizes:?}"
        );
        // The actual wire body wraps the ops in `{"ops": …}`, a handful of
        // bytes `serialized_len`'s split decision (on the ops alone) never
        // counts — the `+ 64` covers exactly that, nothing more.
        assert!(
            sizes.iter().all(|&len| len <= MAX_CHUNK_BYTES + 64),
            "every request body must stay at the 1 MiB cap: {sizes:?}"
        );
        let sent: Vec<i64> = h.mock.uploads().iter().flat_map(|u| u.op_ids()).collect();
        assert_eq!(sent, queued, "every op sent exactly once, in order");
        assert!(h.queue().await.is_empty());
        assert!(h.rejections().await.is_empty());
    }

    #[tokio::test]
    async fn a_large_transaction_goes_in_chunks_of_at_most_500_and_completes_once() {
        let h = harness(vec![Reply::ApplyAll, Reply::ApplyAll, Reply::ApplyAll]).await;
        bulk_update(&h).await;
        let queued = h.queue().await;

        h.connector.upload_data().await.unwrap();

        let uploads = h.mock.uploads();
        assert_eq!(
            uploads.iter().map(|u| u.op_ids().len()).collect::<Vec<_>>(),
            vec![500, 500, 200]
        );
        let sent: Vec<i64> = uploads.iter().flat_map(|u| u.op_ids()).collect();
        assert_eq!(sent, queued);
        assert!(h.queue().await.is_empty());
    }

    #[tokio::test]
    async fn a_failed_middle_chunk_completes_nothing_and_the_retry_sends_all_three() {
        let h = harness(vec![
            Reply::ApplyAll,
            Reply::json(503, json!({ "error": "unavailable" })),
            Reply::ApplyAll,
            Reply::ApplyAll,
            Reply::ApplyAll,
        ])
        .await;
        bulk_update(&h).await;
        let queued = h.queue().await;

        assert!(h.connector.upload_data().await.is_err());
        assert_eq!(
            h.queue().await,
            queued,
            "the first chunk's success completed nothing"
        );
        assert_eq!(
            h.mock.uploads().len(),
            2,
            "the third chunk is not sent after a failure"
        );

        h.connector.upload_data().await.unwrap();

        let uploads = h.mock.uploads();
        assert_eq!(uploads.len(), 5);
        let resent: Vec<i64> = uploads[2..].iter().flat_map(|u| u.op_ids()).collect();
        assert_eq!(resent, queued);
        assert!(h.queue().await.is_empty());
        assert!(h.rejections().await.is_empty());
    }

    #[tokio::test]
    async fn a_rejected_op_whose_row_is_gone_is_recorded_without_a_snapshot() {
        let h = harness(vec![Reply::Reject(vec![(0, 403, "not yours")])]).await;
        h.write(|c| {
            triggers::remove(c).unwrap();
            insert_workspace(c, "w1", "server name");
            triggers::install(c).unwrap();
            // Transaction 1: an edit. Transaction 2: deleting the row.
            rename(c, "w1", "edited");
            c.execute("DELETE FROM workspaces WHERE id = 'w1'", [])
                .unwrap();
        })
        .await;
        let queued = h.queue().await;
        assert_eq!(queued.len(), 2);

        h.connector.upload_data().await.unwrap();

        let rejections = h.rejections().await;
        assert_eq!(rejections.len(), 1);
        assert_eq!(rejections[0].row_id, "w1");
        assert_eq!(rejections[0].code, 403);
        assert_eq!(rejections[0].local_row, None);
        let data: Value = serde_json::from_str(rejections[0].data.as_deref().unwrap()).unwrap();
        assert_eq!(data["name"], json!("edited"));
        // Only the first transaction was taken; the delete is still queued.
        assert_eq!(h.queue().await, vec![queued[1]]);
    }

    fn workspace_count(c: &Connection, id: &str) -> i64 {
        c.query_row("SELECT count(*) FROM workspaces WHERE id = ?1", [id], |r| {
            r.get(0)
        })
        .unwrap()
    }

    /// An insert the server refuses with `409` lost a race for a unique key
    /// (the two-device test's scenario 5), and the next checkpoint brings
    /// the winner. Applying it while the loser is still
    /// here trips the same unique index locally, so that checkpoint fails,
    /// and every one after it — the device never receives anything again.
    /// The loser therefore leaves the device before completion, without a
    /// delete being queued for a row the server never had, and with PowerSync
    /// still knowing the row changed, so the checkpoint puts back whatever
    /// the server does hold under its id.
    #[tokio::test]
    async fn an_insert_refused_as_a_conflict_leaves_the_device_before_completion() {
        let h = harness(vec![Reply::Reject(vec![(
            0,
            409,
            "another row already holds its unique key",
        )])])
        .await;
        h.write(|c| {
            // Transaction 1: the insert the server refuses. Transaction 2: a
            // later write, which must stay queued.
            insert_workspace(c, "w1", "loser");
            insert_workspace(c, "w2", "written meanwhile");
        })
        .await;
        let queued = h.queue().await;
        assert_eq!(queued.len(), 2);

        h.connector.upload_data().await.unwrap();

        let rejections = h.rejections().await;
        assert_eq!(rejections.len(), 1);
        assert_eq!(
            (rejections[0].op.as_str(), rejections[0].code),
            ("PUT", 409)
        );
        assert_eq!(
            name_in(&rejections[0].local_row),
            json!("loser"),
            "snapshotted before it left"
        );
        h.write(|c| {
            assert_eq!(workspace_count(c, "w1"), 0, "the loser is off the device");
            assert_eq!(workspace_count(c, "w2"), 1);
            let tracked: i64 = c
                .query_row(
                    "SELECT count(*) FROM ps_updated_rows WHERE row_id = 'w1'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(
                tracked, 1,
                "the next checkpoint still restores the server's copy"
            );
        })
        .await;
        assert_eq!(
            h.queue().await,
            vec![queued[1]],
            "no delete queued; the later write kept"
        );
    }

    /// Only an insert is withdrawn on a `409`. A refused edit or delete has
    /// no winning row to collide with: the checkpoint reverts it as usual.
    #[tokio::test]
    async fn a_conflict_on_an_edit_or_a_delete_withdraws_nothing() {
        let h = harness(vec![
            Reply::Reject(vec![(0, 409, "conflict")]),
            Reply::Reject(vec![(0, 409, "conflict")]),
        ])
        .await;
        h.write(|c| {
            triggers::remove(c).unwrap();
            insert_workspace(c, "w1", "server name");
            insert_workspace(c, "w2", "server name");
            triggers::install(c).unwrap();
            rename(c, "w1", "refused edit");
            c.execute("DELETE FROM workspaces WHERE id = 'w2'", [])
                .unwrap();
        })
        .await;

        h.connector.upload_data().await.unwrap(); // the PATCH
        h.connector.upload_data().await.unwrap(); // the DELETE

        let ops: Vec<String> = h.rejections().await.into_iter().map(|r| r.op).collect();
        assert_eq!(ops.len(), 2);
        assert!(ops.contains(&"PATCH".to_string()) && ops.contains(&"DELETE".to_string()));
        h.write(|c| {
            let name: String = c
                .query_row("SELECT name FROM workspaces WHERE id = 'w1'", [], |r| {
                    r.get(0)
                })
                .unwrap();
            assert_eq!(name, "refused edit", "left for the checkpoint to revert");
        })
        .await;
        assert!(h.queue().await.is_empty(), "nothing new queued");
    }

    /// Any other refusal of an insert leaves the row to the checkpoint,
    /// which removes it: there is no winner to collide with.
    #[tokio::test]
    async fn an_insert_refused_for_another_reason_stays_until_the_checkpoint() {
        let h = harness(vec![Reply::Reject(vec![(
            0,
            400,
            "name failed validation",
        )])])
        .await;
        h.write(|c| insert_workspace(c, "w1", "refused")).await;

        h.connector.upload_data().await.unwrap();

        assert_eq!(h.rejections().await.len(), 1);
        h.write(|c| assert_eq!(workspace_count(c, "w1"), 1)).await;
        assert!(h.queue().await.is_empty());
    }

    /// A refused parent insert takes its children with it: the API refuses
    /// each child `409` "its parent is missing" rather than keep it as an
    /// orphan. Each of the three gets its own record, with its snapshot; the
    /// children, refused as conflicts, leave the device at once, so nothing
    /// of the subtree is lost silently and nothing is left queued.
    #[tokio::test]
    async fn a_refused_parent_and_its_two_children_are_each_recorded() {
        let h = harness(vec![Reply::Reject(vec![
            (0, 400, "column \"name\" contains a NUL character"),
            (1, 409, "its parent is missing"),
            (2, 409, "its parent is missing"),
        ])])
        .await;
        h.write(|c| {
            c.execute_batch("BEGIN").unwrap();
            insert_workspace(c, "w1", "refused parent");
            for id in ["c1", "c2"] {
                c.execute(
                    "INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at)
                     VALUES (?1, 'w1', ?1, '#000000', 't0', 't0')",
                    [id],
                )
                .unwrap();
            }
            c.execute_batch("COMMIT").unwrap();
        })
        .await;
        assert_eq!(h.queue().await.len(), 3, "one transaction of three inserts");

        h.connector.upload_data().await.unwrap();

        let mut recorded: Vec<(String, String, i64, bool)> = h
            .rejections()
            .await
            .into_iter()
            .map(|r| (r.table_name, r.row_id, r.code, r.local_row.is_some()))
            .collect();
        recorded.sort();
        assert_eq!(
            recorded,
            vec![
                ("clients".to_string(), "c1".to_string(), 409, true),
                ("clients".to_string(), "c2".to_string(), 409, true),
                ("workspaces".to_string(), "w1".to_string(), 400, true),
            ]
        );
        h.write(|c| {
            let clients: i64 = c
                .query_row("SELECT count(*) FROM clients", [], |r| r.get(0))
                .unwrap();
            assert_eq!(clients, 0, "the refused children are off the device");
        })
        .await;
        assert!(
            h.queue().await.is_empty(),
            "nothing left queued, no delete queued"
        );
    }

    /// The same, as the app writes it — one transaction each. Withdrawing the
    /// refused project while its task is still here (queued after it) would
    /// fail the foreign-key check, so the batch could never complete and the
    /// queue would be wedged for good. Instead the project's subtree leaves
    /// with it, each row recorded as it is now —
    /// including edits the server would only have ignored (the stop of a
    /// timer on that task) — and none of its queued ops is sent.
    #[tokio::test]
    async fn a_refused_parent_withdrawn_before_its_childrens_turn_takes_them_along() {
        let h = harness(vec![
            Reply::Reject(vec![(0, 400, "column \"name\" contains a NUL character")]),
            Reply::Reject(vec![(0, 409, "its parent is missing")]),
            Reply::Reject(vec![(0, 409, "its parent is missing")]),
            Reply::Reject(vec![(0, 409, "its parent is missing")]),
        ])
        .await;
        h.write(|c| {
            insert_workspace(c, "w1", "on the server");
            c.execute("DELETE FROM ps_crud", []).unwrap(); // as if uploaded
            c.execute_batch(
                "INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at) \
                   VALUES ('c1', 'w1', 'refused', '#000000', 't0', 't0'); \
                 INSERT INTO projects (id, workspace_id, client_id, name, color, created_at, updated_at) \
                   VALUES ('p1', 'w1', 'c1', 'under it', '#000000', 't0', 't0'); \
                 INSERT INTO tasks (id, project_id, title, created_at, updated_at) \
                   VALUES ('t1', 'p1', 'under that', 't0', 't0'); \
                 INSERT INTO time_entries (id, task_id, start_time, created_at, updated_at) \
                   VALUES ('e1', 't1', 't0', 't0', 't0'); \
                 UPDATE time_entries SET end_time = 't9', duration_ms = 5400000 WHERE id = 'e1';",
            )
            .unwrap();
        })
        .await;
        assert_eq!(
            h.queue().await.len(),
            5,
            "five transactions, the last a timer stop"
        );

        for _ in 0..5 {
            h.connector.upload_data().await.expect("no batch is wedged");
        }

        assert_eq!(
            h.mock.uploads().len(),
            2,
            "only the client and the project were sent"
        );
        assert!(
            h.queue().await.is_empty(),
            "no op of the subtree is left queued"
        );
        let mut recorded: Vec<(String, i64, String)> = h
            .rejections()
            .await
            .into_iter()
            .map(|r| (r.row_id, r.code, r.reason))
            .collect();
        recorded.sort();
        let expected = [
            ("c1", 400, "column \"name\" contains a NUL character"),
            ("e1", 409, "its parent was refused"),
            ("p1", 409, "its parent is missing"),
            ("t1", 409, "its parent was refused"),
        ];
        assert_eq!(
            recorded,
            expected.map(|(id, code, reason)| (id.to_string(), code, reason.to_string()))
        );
        let entry = h
            .rejections()
            .await
            .into_iter()
            .find(|r| r.row_id == "e1")
            .unwrap();
        let row: Value =
            serde_json::from_str(entry.local_row.as_deref().expect("a snapshot")).unwrap();
        assert_eq!(
            (row["end_time"].clone(), row["duration_ms"].clone()),
            (json!("t9"), json!(5400000)),
            "the stopped entry"
        );
        h.write(|c| {
            for (table, id) in [("projects", "p1"), ("tasks", "t1"), ("time_entries", "e1")] {
                let n: i64 = c
                    .query_row(
                        &format!("SELECT count(*) FROM {table} WHERE id = ?1"),
                        [id],
                        |r| r.get(0),
                    )
                    .unwrap();
                assert_eq!(n, 0, "{table} {id} left with the refused project");
            }
        })
        .await;
    }

    /// Once its turn has ended — a halt or a pause, the moment it begins —
    /// the connector reaches nothing, though the SDK may still call it until
    /// it has disconnected: no request, and the queue untouched.
    #[tokio::test]
    async fn once_its_turn_has_ended_the_connector_neither_fetches_credentials_nor_uploads() {
        let h = harness(vec![]).await;
        h.write(|c| insert_workspace(c, "w1", "queued at the halt"))
            .await;
        let queued = h.queue().await;

        h.turns.end();

        assert!(h.authenticator.resolve_credentials().await.is_err());
        assert!(h.connector.upload_data().await.is_err());
        assert!(h.mock.requests().is_empty(), "nothing reached the API");
        assert_eq!(h.queue().await, queued, "the queue is untouched");
    }

    fn token_for(endpoint: &str, token: &str) -> Reply {
        Reply::json(
            200,
            json!({ "token": token, "endpoint": endpoint, "expiresAt": 1 }),
        )
    }

    #[tokio::test]
    async fn resolve_credentials_asks_the_api_for_a_fresh_powersync_token_each_time() {
        let h = harness(vec![
            token_for(ENDPOINT, "ps-token"),
            token_for(ENDPOINT, "ps-token-2"),
        ])
        .await;
        assert!(h.authenticator.credentials.last().is_none());
        let token = h.authenticator.resolve_credentials().await.unwrap();
        assert_eq!(*token, "ps-token");
        // nothing cached: the next call asks again
        let token = h.authenticator.resolve_credentials().await.unwrap();
        assert_eq!(*token, "ps-token-2");
        // the address is noted for the sync details, the token never
        let seen = h.authenticator.credentials.last().unwrap();
        assert_eq!(seen.endpoint, ENDPOINT);
        assert!(h.moved.lock().unwrap().is_empty());
    }

    /// A token for another address never reaches the SDK, which would send
    /// it to the address it was connected with: the new address is reported
    /// instead, once, however often the SDK asks before the controller has
    /// connected again.
    #[tokio::test]
    async fn a_token_for_another_address_is_refused_and_the_address_reported_once() {
        let other = "http://127.0.0.1:9999";
        let h = harness(vec![token_for(other, "t1"), token_for(other, "t2")]).await;

        assert!(h.authenticator.resolve_credentials().await.is_err());
        assert!(h.authenticator.resolve_credentials().await.is_err());

        assert_eq!(*h.moved.lock().unwrap(), vec![other.to_string()]);
        // the sync details show where the API points now
        assert_eq!(h.authenticator.credentials.last().unwrap().endpoint, other);
    }
}
