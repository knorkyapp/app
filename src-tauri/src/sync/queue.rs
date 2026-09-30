//! The upload queue and PowerSync's memory of the server, as sign-out,
//! resync and rebuild handle them: count the queue, keep what it holds as
//! rejections, and forget the server's state.

use powersync::{CrudEntry, UpdateType};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Map, Value};

use super::rejections;

/// The code a change that was never sent is recorded with.
pub const NOT_SENT: u16 = 0;

/// Changes waiting to upload, and refused changes not yet dismissed.
pub fn counts(c: &Connection) -> Result<(i64, i64), String> {
    let pending = c
        .query_row("SELECT count(*) FROM ps_crud", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let rejected = c
        .query_row(
            "SELECT count(*) FROM sync_rejections WHERE dismissed_at IS NULL",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok((pending, rejected))
}

/// Copies every waiting change into `sync_rejections` (code `0`, with the
/// row as it is now) — or, unless `force`, reports how many there are.
pub fn keep_pending(c: &Connection, force: bool, reason: &str) -> Result<Result<(), i64>, String> {
    let entries = pending_entries(c)?;
    if entries.is_empty() {
        return Ok(Ok(()));
    }
    if !force {
        return Ok(Err(entries.len() as i64));
    }
    let rows: Vec<(&CrudEntry, u16, String)> = entries
        .iter()
        .map(|e| (e, NOT_SENT, reason.to_string()))
        .collect();
    rejections::record(c, &rows)?;
    Ok(Ok(()))
}

/// The upload queue, oldest first, read the way the SDK reads it.
pub fn pending_entries(c: &Connection) -> Result<Vec<CrudEntry>, String> {
    #[derive(Deserialize)]
    struct Queued {
        op: UpdateType,
        #[serde(rename = "type")]
        table: String,
        id: String,
        data: Option<Map<String, Value>>,
        metadata: Option<String>,
    }
    let mut stmt = c
        .prepare("SELECT id, tx_id, data FROM ps_crud ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut entries = Vec::new();
    for row in rows {
        let (client_id, transaction_id, data) = row.map_err(|e| e.to_string())?;
        let q: Queued = serde_json::from_str(&data)
            .map_err(|e| format!("reading queued change {client_id}: {e}"))?;
        entries.push(CrudEntry {
            client_id,
            transaction_id,
            update_type: q.op,
            table: q.table,
            id: q.id,
            metadata: q.metadata,
            data: q.data,
            previous_values: None,
        });
    }
    Ok(entries)
}

/// Forgets everything PowerSync knows about the server — buckets, oplog,
/// the upload queue — and leaves the rows alone (no raw table declares a
/// `clear` statement). The caller runs it in a savepoint: the core requires
/// a transaction.
pub fn clear_server_state(c: &Connection) -> Result<(), String> {
    c.query_row("SELECT powersync_clear(0)", [], |_| Ok(()))
        .map_err(|e| format!("clearing the sync state: {e}"))
}
