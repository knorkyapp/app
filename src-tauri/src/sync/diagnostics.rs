//! What the sync details' expert mode shows: everything the controller
//! knows about sync on this device beyond the status view — the stream's
//! own state, each error with its kind and since when it shows, the markers,
//! the addresses and the upload queue itself. Never a token.
//!
//! The web app answers the same shape from `src/sync/diagnostics.ts`.

use std::sync::Mutex;

use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;

use super::status::{ErrorKind, StatusSnapshot, SyncError};

/// How many waiting changes the details list; the total is always counted.
pub const QUEUE_LIMIT: i64 = 100;

/// One error as the details show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorDetails {
    pub message: String,
    pub kind: ErrorKind,
    /// When an error on this side first showed, RFC 3339. Kept while the
    /// message changes, as long as some error shows.
    pub since: String,
}

/// The SDK's stream, as the watcher last saw it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamDetails {
    pub connected: bool,
    pub downloading: bool,
    pub uploading: bool,
    pub download_error: Option<ErrorDetails>,
    pub upload_error: Option<ErrorDetails>,
    pub last_synced_at: Option<String>,
    /// When the watcher looked, RFC 3339.
    pub observed_at: String,
}

/// Since when each side's error shows: the watcher's memory for
/// [`ErrorDetails::since`].
#[derive(Debug, Default)]
pub struct ErrorSince {
    download: Option<String>,
    upload: Option<String>,
}

fn since(slot: &mut Option<String>, error: Option<&SyncError>, now: &str) -> Option<ErrorDetails> {
    let Some(error) = error else {
        *slot = None;
        return None;
    };
    let since = slot.get_or_insert_with(|| now.to_string()).clone();
    Some(ErrorDetails {
        message: error.message.clone(),
        kind: error.kind,
        since,
    })
}

impl ErrorSince {
    /// The details for the snapshot a view was computed from, at `now`.
    pub fn step(&mut self, shown: &StatusSnapshot, now: &str) -> StreamDetails {
        StreamDetails {
            connected: shown.connected,
            downloading: shown.downloading,
            uploading: shown.uploading,
            download_error: since(&mut self.download, shown.download_error.as_ref(), now),
            upload_error: since(&mut self.upload, shown.upload_error.as_ref(), now),
            last_synced_at: shown.last_synced_at.clone(),
            observed_at: now.to_string(),
        }
    }
}

/// The PowerSync service address the API last handed out, and when.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialsSeen {
    pub endpoint: String,
    pub fetched_at: String,
}

/// Where the connector notes each fetch of credentials, for the details.
#[derive(Debug, Default)]
pub struct CredentialsLog(Mutex<Option<CredentialsSeen>>);

impl CredentialsLog {
    pub fn note(&self, endpoint: &str) {
        *self.0.lock().unwrap() = Some(CredentialsSeen {
            endpoint: endpoint.to_string(),
            fetched_at: now(),
        });
    }

    pub fn last(&self) -> Option<CredentialsSeen> {
        self.0.lock().unwrap().clone()
    }
}

/// One waiting change in the upload queue (`ps_crud`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueItem {
    pub id: i64,
    pub tx_id: Option<i64>,
    /// `PUT`, `PATCH` or `DELETE`.
    pub op: String,
    pub table: String,
    pub row_id: String,
    pub data: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct QueueDetails {
    pub total: i64,
    /// The oldest [`QUEUE_LIMIT`] of them, oldest first.
    pub entries: Vec<QueueItem>,
}

/// The upload queue: its size and its oldest entries. An entry whose JSON
/// cannot be read is listed with what is known, never left out.
pub fn queue_details(c: &Connection) -> Result<QueueDetails, String> {
    let total: i64 = c
        .query_row("SELECT count(*) FROM ps_crud", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let mut stmt = c
        .prepare("SELECT id, tx_id, data FROM ps_crud ORDER BY id LIMIT ?1")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([QUEUE_LIMIT], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Option<i64>>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut entries = Vec::new();
    for row in rows {
        let (id, tx_id, raw) = row.map_err(|e| e.to_string())?;
        entries.push(queue_item(id, tx_id, &raw));
    }
    Ok(QueueDetails { total, entries })
}

fn queue_item(id: i64, tx_id: Option<i64>, raw: &str) -> QueueItem {
    let parsed: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
    let text = |key: &str| parsed[key].as_str().unwrap_or("?").to_string();
    QueueItem {
        id,
        tx_id,
        op: text("op"),
        table: text("type"),
        row_id: text("id"),
        data: parsed.get("data").filter(|d| !d.is_null()).cloned(),
    }
}

/// Everything the expert mode shows. `stream` is `None` while sync is not
/// connected here; `transition` says a sign-in, sign-out or resync holds
/// the controller, which then cannot say whether it is connected.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDiagnostics {
    pub platform: &'static str,
    pub transition: bool,
    pub connected: Option<bool>,
    pub subject: Option<String>,
    pub paused: bool,
    pub paused_for_protocol: Option<u32>,
    pub protocol: u32,
    pub needs_resync: bool,
    pub enabled_for: Option<String>,
    pub device_id: String,
    pub api_url: Option<String>,
    pub credentials: Option<CredentialsSeen>,
    pub first_sync_pending: bool,
    pub stream: Option<StreamDetails>,
    pub queue: QueueDetails,
    /// The folder the desktop writes its log file to.
    pub log_dir: Option<String>,
}

/// Now, RFC 3339 with milliseconds, as every time the details show.
pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn error(message: &str, kind: ErrorKind) -> Option<SyncError> {
        Some(SyncError {
            message: message.into(),
            kind,
        })
    }

    #[test]
    fn an_error_keeps_the_time_it_first_showed_until_it_goes() {
        let mut since = ErrorSince::default();
        let failing = StatusSnapshot {
            active: true,
            download_error: error("HTTP error: refused", ErrorKind::Transient),
            ..Default::default()
        };
        let first = since.step(&failing, "t1");
        assert_eq!(first.download_error.unwrap().since, "t1");
        // another message, still failing: the same since
        let other = StatusSnapshot {
            download_error: error("a 400", ErrorKind::Persistent),
            ..failing.clone()
        };
        let second = since.step(&other, "t2").download_error.unwrap();
        assert_eq!(second.since, "t1");
        assert_eq!(second.kind, ErrorKind::Persistent);
        assert_eq!(second.message, "a 400");
        // gone, then back: a new since
        assert!(since
            .step(&StatusSnapshot::default(), "t3")
            .download_error
            .is_none());
        assert_eq!(
            since.step(&failing, "t4").download_error.unwrap().since,
            "t4"
        );
    }

    #[test]
    fn download_and_upload_errors_are_timed_apart() {
        let mut since = ErrorSince::default();
        let up = StatusSnapshot {
            upload_error: error("wedged", ErrorKind::Persistent),
            ..Default::default()
        };
        since.step(&up, "t1");
        let both = StatusSnapshot {
            download_error: error("HTTP error: x", ErrorKind::Transient),
            ..up.clone()
        };
        let d = since.step(&both, "t2");
        assert_eq!(d.upload_error.unwrap().since, "t1");
        assert_eq!(d.download_error.unwrap().since, "t2");
        assert_eq!(d.observed_at, "t2");
    }

    #[test]
    fn error_kinds_cross_as_the_web_names_them() {
        let names: Vec<Value> = [
            ErrorKind::Transient,
            ErrorKind::SignIn,
            ErrorKind::Persistent,
        ]
        .iter()
        .map(|k| serde_json::to_value(k).unwrap())
        .collect();
        assert_eq!(names, ["transient", "signin", "persistent"]);
    }

    fn queue_db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE ps_crud (id INTEGER PRIMARY KEY AUTOINCREMENT, tx_id INTEGER, data TEXT)",
        )
        .unwrap();
        c
    }

    #[test]
    fn the_queue_lists_its_oldest_entries_and_counts_them_all() {
        let c = queue_db();
        c.execute(
            "INSERT INTO ps_crud (tx_id, data) VALUES (1, ?1)",
            [r#"{"op":"PUT","type":"tasks","id":"t1","data":{"title":"A"}}"#],
        )
        .unwrap();
        c.execute(
            "INSERT INTO ps_crud (tx_id, data) VALUES (2, ?1)",
            [r#"{"op":"DELETE","type":"projects","id":"p1"}"#],
        )
        .unwrap();
        c.execute(
            "INSERT INTO ps_crud (tx_id, data) VALUES (3, 'not json')",
            [],
        )
        .unwrap();
        let q = queue_details(&c).unwrap();
        assert_eq!(q.total, 3);
        assert_eq!(
            q.entries
                .iter()
                .map(|e| (e.op.as_str(), e.table.as_str(), e.row_id.as_str()))
                .collect::<Vec<_>>(),
            [
                ("PUT", "tasks", "t1"),
                ("DELETE", "projects", "p1"),
                ("?", "?", "?")
            ]
        );
        assert_eq!(q.entries[0].data, Some(serde_json::json!({ "title": "A" })));
        assert_eq!(q.entries[1].data, None);
        assert_eq!(q.entries[0].tx_id, Some(1));
    }

    #[test]
    fn the_queue_lists_at_most_its_limit() {
        let c = queue_db();
        for i in 0..QUEUE_LIMIT + 5 {
            c.execute(
                "INSERT INTO ps_crud (tx_id, data) VALUES (?1, ?2)",
                rusqlite::params![i, format!(r#"{{"op":"PATCH","type":"tasks","id":"t{i}"}}"#)],
            )
            .unwrap();
        }
        let q = queue_details(&c).unwrap();
        assert_eq!(q.total, QUEUE_LIMIT + 5);
        assert_eq!(q.entries.len() as i64, QUEUE_LIMIT);
        assert_eq!(q.entries[0].row_id, "t0");
    }

    #[test]
    fn the_credentials_log_keeps_the_address_not_the_token() {
        let log = CredentialsLog::default();
        assert!(log.last().is_none());
        log.note("http://ps:8090");
        let seen = log.last().unwrap();
        assert_eq!(seen.endpoint, "http://ps:8090");
        let json = serde_json::to_value(&seen).unwrap();
        assert_eq!(json.as_object().unwrap().len(), 2);
    }
}
