//! The SQL bridge: the frontend's data layer (`src/storage/sql/`) builds every
//! query, and these commands run them on the local database. Rust knows
//! nothing about workspaces, tasks or entries here; it carries SQL across.
//!
//! Reads run on one of the read-only connections and must be a plain SELECT.
//! Writes only happen inside a
//! transaction: `sql_begin` leases the single writer and keeps it until
//! `sql_commit` or `sql_rollback`, so every statement of one save runs on one
//! connection, sees its own uncommitted rows, and lands all or nothing. A
//! transaction nobody finishes is rolled back after [`IDLE_TIMEOUT`], so a
//! reloaded window cannot hold the writer forever.
//!
//! The bridge accepts data statements only: SELECT, INSERT, UPDATE, DELETE,
//! and the savepoints the data layer nests with. Everything else — PRAGMA,
//! ATTACH, DDL, transaction control, VACUUM — is refused before it is
//! prepared, so script running in the window cannot turn a reader writable,
//! drop sync's triggers, or write a file elsewhere through SQL.
//!
//! The lease lives on its own blocking thread for the transaction's lifetime:
//! a leased connection never crosses threads, and the async runtime is never
//! blocked by a statement. Dropping the lease is what makes PowerSync see the
//! writes (its update hooks fire on release), exactly as with `AppDb::write`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{Map, Number, Value as Json};
use tauri::State;
use tokio::sync::oneshot;

use crate::db_handle::AppDb;

/// How long an open transaction may wait for its next statement before it is
/// rolled back. Generous: a statement round trip takes well under a
/// millisecond, so only a window that went away hits this.
const IDLE_TIMEOUT: Duration = Duration::from_secs(30);

/// Where a statement is about to run, which decides what it may be.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Place {
    /// A read-only connection: a plain SELECT, nothing else.
    Reader,
    /// The writer, inside a transaction the bridge opened.
    Transaction,
}

/// The first `n` keywords of `sql`, upper-cased, past whitespace and comments.
fn keywords(sql: &str, n: usize) -> Vec<String> {
    let mut rest = sql;
    let mut out = Vec::new();
    while out.len() < n {
        rest = rest.trim_start();
        if let Some(after) = rest.strip_prefix("--") {
            rest = after.split_once('\n').map_or("", |(_, r)| r);
        } else if let Some(after) = rest.strip_prefix("/*") {
            rest = after.split_once("*/").map_or("", |(_, r)| r);
        } else {
            let end = rest
                .find(|c: char| !c.is_ascii_alphabetic())
                .unwrap_or(rest.len());
            if end == 0 {
                break;
            }
            out.push(rest[..end].to_ascii_uppercase());
            rest = &rest[end..];
        }
    }
    out
}

/// Refuse a statement the bridge does not carry to `place`.
fn check_allowed(sql: &str, place: Place) -> Result<(), String> {
    let words = keywords(sql, 2);
    let first = words.first().map(String::as_str).unwrap_or("");
    let allowed = match place {
        Place::Reader => matches!(first, "SELECT" | "WITH"),
        Place::Transaction => match first {
            "SELECT" | "WITH" | "INSERT" | "UPDATE" | "DELETE" | "SAVEPOINT" | "RELEASE" => true,
            // `ROLLBACK TO` undoes a savepoint; a bare ROLLBACK would end
            // the bridge's own transaction from under it.
            "ROLLBACK" => words.get(1).map(String::as_str) == Some("TO"),
            _ => false,
        },
    };
    if allowed {
        Ok(())
    } else {
        Err(format!(
            "the SQL bridge does not run `{first}` statements here"
        ))
    }
}

/// The result of one statement: the rows it returned (empty for a write) and
/// how many rows it changed (0 for a read).
#[derive(Debug, Serialize, PartialEq)]
pub struct StatementResult {
    pub rows: Vec<Map<String, Json>>,
    pub changes: usize,
}

enum Msg {
    Run {
        sql: String,
        params: Vec<Json>,
        reply: oneshot::Sender<Result<StatementResult, String>>,
    },
    Finish {
        commit: bool,
        reply: oneshot::Sender<Result<(), String>>,
    },
}

/// Tauri-managed state: the transactions currently open, by id.
pub struct SqlTransactions {
    next: AtomicU64,
    open: Arc<Mutex<HashMap<u64, mpsc::Sender<Msg>>>>,
    idle_timeout: Duration,
}

impl Default for SqlTransactions {
    fn default() -> Self {
        Self::with_idle_timeout(IDLE_TIMEOUT)
    }
}

impl SqlTransactions {
    pub fn with_idle_timeout(idle_timeout: Duration) -> Self {
        Self {
            next: AtomicU64::new(0),
            open: Arc::default(),
            idle_timeout,
        }
    }

    fn sender(&self, tx: u64) -> Result<mpsc::Sender<Msg>, String> {
        self.open
            .lock()
            .map_err(|e| e.to_string())?
            .get(&tx)
            .cloned()
            .ok_or_else(|| format!("transaction {tx} is not open"))
    }

    fn forget(&self, tx: u64) {
        forget(&self.open, tx);
    }

    /// Open a transaction on the writer of `db`. Resolves once `BEGIN` has
    /// run, which waits for the writer like any other write does.
    pub async fn begin(&self, db: &AppDb) -> Result<u64, String> {
        let database = db.database().await?;
        let tx = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        let (sender, receiver) = mpsc::channel::<Msg>();
        self.open
            .lock()
            .map_err(|e| e.to_string())?
            .insert(tx, sender);
        let (ready_tx, ready_rx) = oneshot::channel::<Result<(), String>>();
        let handle = tokio::runtime::Handle::current();
        let open = self.open.clone();
        let idle_timeout = self.idle_timeout;
        tokio::task::spawn_blocking(move || {
            let pending_reply = {
                let conn = match handle.block_on(database.writer()) {
                    Ok(conn) => conn,
                    Err(e) => {
                        forget(&open, tx);
                        let _ = ready_tx.send(Err(e.to_string()));
                        return;
                    }
                };
                if let Err(e) = conn.execute_batch("BEGIN") {
                    forget(&open, tx);
                    let _ = ready_tx.send(Err(e.to_string()));
                    return;
                }
                let _ = ready_tx.send(Ok(()));
                serve(&conn, &receiver, idle_timeout)
                // The lease drops here: PowerSync hears about the writes now.
            };
            forget(&open, tx);
            // Answered only once the writer is released, so whatever the
            // caller does next sees the commit and PowerSync has seen it too.
            if let Some((reply, result)) = pending_reply {
                let _ = reply.send(result);
            }
        });
        if let Err(e) = ready_rx
            .await
            .map_err(|_| "the transaction could not start".to_string())
            .and_then(|r| r)
        {
            self.forget(tx);
            return Err(e);
        }
        Ok(tx)
    }

    pub async fn run(
        &self,
        tx: u64,
        sql: String,
        params: Vec<Json>,
    ) -> Result<StatementResult, String> {
        let (reply, answer) = oneshot::channel();
        self.sender(tx)?
            .send(Msg::Run { sql, params, reply })
            .map_err(|_| self.ended(tx))?;
        answer.await.map_err(|_| self.ended(tx))?
    }

    pub async fn finish(&self, tx: u64, commit: bool) -> Result<(), String> {
        let sender = self.sender(tx)?;
        self.forget(tx);
        let (reply, answer) = oneshot::channel();
        sender
            .send(Msg::Finish { commit, reply })
            .map_err(|_| ended_message(tx))?;
        answer.await.map_err(|_| ended_message(tx))?
    }

    fn ended(&self, tx: u64) -> String {
        self.forget(tx);
        ended_message(tx)
    }
}

fn forget(open: &Mutex<HashMap<u64, mpsc::Sender<Msg>>>, tx: u64) {
    if let Ok(mut open) = open.lock() {
        open.remove(&tx);
    }
}

fn ended_message(tx: u64) -> String {
    format!("transaction {tx} has ended (rolled back after waiting too long for a statement)")
}

type FinishReply = (oneshot::Sender<Result<(), String>>, Result<(), String>);

/// The transaction's thread: run statements until told to finish, or roll
/// back when nothing arrives in time. Returns the answer to a finish, for the
/// caller to send once the lease is released.
fn serve(
    conn: &Connection,
    receiver: &mpsc::Receiver<Msg>,
    idle_timeout: Duration,
) -> Option<FinishReply> {
    loop {
        match receiver.recv_timeout(idle_timeout) {
            Ok(Msg::Run { sql, params, reply }) => {
                let _ = reply.send(run_statement(conn, &sql, &params, Place::Transaction));
            }
            Ok(Msg::Finish { commit, reply }) => {
                let result = if commit {
                    conn.execute_batch("COMMIT").map_err(|e| e.to_string())
                } else {
                    Ok(())
                };
                // A failed COMMIT (a deferred foreign key, say) leaves the
                // transaction open; roll it back so the writer is clean.
                if !commit || result.is_err() {
                    let _ = conn.execute_batch("ROLLBACK");
                }
                return Some((reply, result));
            }
            Err(_) => {
                let _ = conn.execute_batch("ROLLBACK");
                return None;
            }
        }
    }
}

/// Run one statement with bound parameters, if `place` accepts it. Exactly one
/// statement: rusqlite refuses SQL that carries a second one.
pub fn run_statement(
    conn: &Connection,
    sql: &str,
    params: &[Json],
    place: Place,
) -> Result<StatementResult, String> {
    check_allowed(sql, place)?;
    let bound = params.iter().map(to_sql).collect::<Result<Vec<_>, _>>()?;
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    // `WITH … DELETE` starts like a read; SQLite knows better.
    if place == Place::Reader && !stmt.readonly() {
        return Err("the SQL bridge runs only reads outside a transaction".into());
    }
    if stmt.column_count() == 0 {
        let changes = stmt
            .execute(rusqlite::params_from_iter(bound))
            .map_err(|e| e.to_string())?;
        return Ok(StatementResult {
            rows: Vec::new(),
            changes,
        });
    }
    let names: Vec<String> = stmt.column_names().iter().map(|n| n.to_string()).collect();
    let mut rows = stmt
        .query(rusqlite::params_from_iter(bound))
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut object = Map::with_capacity(names.len());
        for (i, name) in names.iter().enumerate() {
            let value = row.get_ref(i).map_err(|e| e.to_string())?;
            object.insert(name.clone(), from_sql(value)?);
        }
        out.push(object);
    }
    Ok(StatementResult {
        rows: out,
        changes: 0,
    })
}

/// A JSON parameter as SQLite sees it. Booleans become 0/1, as every boolean
/// column in schema.sql stores them. Arrays and objects are refused: the data
/// layer serialises its JSON columns itself.
fn to_sql(value: &Json) -> Result<SqlValue, String> {
    Ok(match value {
        Json::Null => SqlValue::Null,
        Json::Bool(b) => SqlValue::Integer(i64::from(*b)),
        Json::Number(n) => match n.as_i64() {
            Some(i) => SqlValue::Integer(i),
            None => SqlValue::Real(
                n.as_f64()
                    .ok_or_else(|| format!("unsupported number {n}"))?,
            ),
        },
        Json::String(s) => SqlValue::Text(s.clone()),
        other => return Err(format!("no SQLite binding for {other}")),
    })
}

fn from_sql(value: ValueRef<'_>) -> Result<Json, String> {
    Ok(match value {
        ValueRef::Null => Json::Null,
        ValueRef::Integer(i) => Json::Number(i.into()),
        ValueRef::Real(f) => Number::from_f64(f).map_or(Json::Null, Json::Number),
        ValueRef::Text(t) => Json::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(_) => return Err("blob columns are not supported by the SQL bridge".into()),
    })
}

/// A read on one of the read-only connections.
#[tauri::command]
pub async fn sql_query(
    db: State<'_, AppDb>,
    sql: String,
    params: Vec<Json>,
) -> Result<Vec<Map<String, Json>>, String> {
    db.read(|c| run_statement(c, &sql, &params, Place::Reader).map(|r| r.rows))
        .await
}

#[tauri::command]
pub async fn sql_begin(
    db: State<'_, AppDb>,
    txs: State<'_, SqlTransactions>,
) -> Result<u64, String> {
    txs.begin(&db).await
}

#[tauri::command]
pub async fn sql_run(
    txs: State<'_, SqlTransactions>,
    tx: u64,
    sql: String,
    params: Vec<Json>,
) -> Result<StatementResult, String> {
    txs.run(tx, sql, params).await
}

#[tauri::command]
pub async fn sql_commit(txs: State<'_, SqlTransactions>, tx: u64) -> Result<(), String> {
    txs.finish(tx, true).await
}

#[tauri::command]
pub async fn sql_rollback(txs: State<'_, SqlTransactions>, tx: u64) -> Result<(), String> {
    txs.finish(tx, false).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    async fn open(dir: &tempfile::TempDir) -> AppDb {
        AppDb::new(crate::db::open(dir.path().join("z.db")).await.unwrap())
    }

    const INSERT_WS: &str = "INSERT INTO workspaces (id, name, color, created_at, updated_at) \
                             VALUES (?, ?, '#000000', 'now', 'now')";

    async fn names(db: &AppDb) -> Vec<String> {
        db.read(|c| {
            run_statement(
                c,
                "SELECT name FROM workspaces ORDER BY name",
                &[],
                Place::Reader,
            )
        })
        .await
        .unwrap()
        .rows
        .into_iter()
        .map(|r| r["name"].as_str().unwrap().to_string())
        .collect()
    }

    #[test]
    fn values_round_trip_with_their_types() {
        let conn = Connection::open_in_memory().unwrap();
        let out = run_statement(
            &conn,
            "SELECT ? AS n, ? AS r, ? AS t, ? AS z, ? AS b",
            &[json!(42), json!(2.5), json!("x"), Json::Null, json!(true)],
            Place::Reader,
        )
        .unwrap();
        assert_eq!(
            Json::Object(out.rows[0].clone()),
            json!({"n": 42, "r": 2.5, "t": "x", "z": null, "b": 1})
        );
    }

    #[test]
    fn a_write_reports_its_changes_and_no_rows() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE t (x); INSERT INTO t VALUES (1), (2);")
            .unwrap();
        let out = run_statement(&conn, "UPDATE t SET x = x + 1", &[], Place::Transaction).unwrap();
        assert_eq!(
            out,
            StatementResult {
                rows: vec![],
                changes: 2
            }
        );
    }

    #[test]
    fn a_second_statement_is_refused() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE t (x)").unwrap();
        assert!(run_statement(&conn, "SELECT 1; DROP TABLE t", &[], Place::Transaction).is_err());
        assert!(
            conn.prepare("SELECT * FROM t").is_ok(),
            "the table must survive"
        );
    }

    #[test]
    fn arrays_and_objects_are_refused_as_parameters() {
        let conn = Connection::open_in_memory().unwrap();
        assert!(run_statement(&conn, "SELECT ?", &[json!([1])], Place::Reader).is_err());
        assert!(run_statement(&conn, "SELECT ?", &[json!({"a": 1})], Place::Reader).is_err());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_read_cannot_write() {
        let dir = tempfile::tempdir().unwrap();
        let db = open(&dir).await;
        let err = db
            .read(|c| run_statement(c, INSERT_WS, &[json!("a"), json!("A")], Place::Reader))
            .await
            .unwrap_err();
        assert!(err.contains("does not run `INSERT`"), "{err}");
        assert!(names(&db).await.is_empty());
    }

    #[test]
    fn a_read_must_be_a_plain_select() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE t (x); INSERT INTO t VALUES (1);")
            .unwrap();
        for sql in [
            "PRAGMA query_only = 0",
            "BEGIN",
            "  -- a comment first\n  pragma query_only = 0",
            "/* hidden */ ATTACH DATABASE 'x.db' AS x",
            "WITH gone AS (SELECT 1) DELETE FROM t",
        ] {
            assert!(
                run_statement(&conn, sql, &[], Place::Reader).is_err(),
                "{sql} must be refused as a read"
            );
        }
        let count: i64 = conn
            .query_row("SELECT count(*) FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1, "nothing the refused statements did may stick");
        assert!(run_statement(
            &conn,
            "WITH a AS (SELECT 1) SELECT * FROM a",
            &[],
            Place::Reader
        )
        .is_ok());
    }

    #[tokio::test]
    async fn a_restore_reads_columns_and_broken_references_through_the_bridge() {
        // The complete backup's restore (src/storage/sql/tableDump.ts) reads
        // both pragmas through their table-valued functions, in its write
        // transaction: no `PRAGMA` statement, which the bridge refuses.
        let dir = tempfile::tempdir().unwrap();
        let db = open(&dir).await;
        db.write(|c| {
            c.execute_batch("BEGIN").unwrap(); // deferred keys are checked at COMMIT
            let cols = run_statement(
                c,
                "SELECT name FROM pragma_table_info(?) ORDER BY cid",
                &[json!("workspaces")],
                Place::Transaction,
            )?;
            assert_eq!(cols.rows[0]["name"], json!("id"));

            run_statement(
                c,
                "INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at)                  VALUES ('c1', 'missing', 'C', '#000000', 'now', 'now')",
                &[],
                Place::Transaction,
            )?;
            let broken = run_statement(
                c,
                "SELECT \"table\", parent FROM pragma_foreign_key_check LIMIT 5",
                &[],
                Place::Transaction,
            )?;
            assert_eq!(broken.rows.len(), 1);
            assert_eq!(broken.rows[0]["table"], json!("clients"));
            assert_eq!(broken.rows[0]["parent"], json!("workspaces"));
            c.execute_batch("ROLLBACK").unwrap();
            Ok(())
        })
        .await
        .unwrap();
    }

    #[test]
    fn a_transaction_carries_data_statements_and_savepoints_only() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE t (x); BEGIN;").unwrap();
        for sql in [
            "PRAGMA foreign_keys = OFF",
            "ATTACH DATABASE 'x.db' AS x",
            "DROP TABLE t",
            "CREATE TABLE u (y)",
            "VACUUM",
            "COMMIT",
            "BEGIN",
            "ROLLBACK",
            "DETACH x",
        ] {
            assert!(
                run_statement(&conn, sql, &[], Place::Transaction).is_err(),
                "{sql} must be refused in a transaction"
            );
        }
        for sql in [
            "SAVEPOINT sp_1",
            "INSERT INTO t VALUES (1)",
            "ROLLBACK TO SAVEPOINT sp_1",
            "RELEASE SAVEPOINT sp_1",
            "UPDATE t SET x = 2",
            "DELETE FROM t",
            "SELECT * FROM t",
        ] {
            run_statement(&conn, sql, &[], Place::Transaction)
                .unwrap_or_else(|e| panic!("{sql}: {e}"));
        }
        assert!(!conn.is_autocommit(), "the outer transaction is still open");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_abandoned_transaction_is_rolled_back_and_frees_the_writer() {
        let dir = tempfile::tempdir().unwrap();
        let db = open(&dir).await;
        let txs = SqlTransactions::with_idle_timeout(Duration::from_millis(100));
        let tx = txs.begin(&db).await.unwrap();
        txs.run(tx, INSERT_WS.into(), vec![json!("a"), json!("A")])
            .await
            .unwrap();

        tokio::time::sleep(Duration::from_millis(400)).await;

        assert!(names(&db).await.is_empty(), "the write was rolled back");
        assert!(txs.open.lock().unwrap().is_empty(), "and forgotten");
        let err = txs.run(tx, "SELECT 1".into(), vec![]).await.unwrap_err();
        assert!(err.contains("not open"), "{err}");
        // the writer is free again
        let next = txs.begin(&db).await.unwrap();
        txs.finish(next, false).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_committed_transaction_is_visible_to_readers() {
        let dir = tempfile::tempdir().unwrap();
        let db = open(&dir).await;
        let txs = SqlTransactions::default();
        let tx = txs.begin(&db).await.unwrap();
        txs.run(tx, INSERT_WS.into(), vec![json!("a"), json!("A")])
            .await
            .unwrap();
        // the transaction sees its own row before committing
        let inside = txs
            .run(tx, "SELECT count(*) AS n FROM workspaces".into(), vec![])
            .await
            .unwrap();
        assert_eq!(inside.rows[0]["n"], json!(1));
        txs.finish(tx, true).await.unwrap();
        assert_eq!(names(&db).await, vec!["A"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_rolled_back_transaction_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let db = open(&dir).await;
        let txs = SqlTransactions::default();
        let tx = txs.begin(&db).await.unwrap();
        txs.run(tx, INSERT_WS.into(), vec![json!("a"), json!("A")])
            .await
            .unwrap();
        txs.finish(tx, false).await.unwrap();
        assert!(names(&db).await.is_empty());
        // and the id is gone
        assert!(txs.run(tx, "SELECT 1".into(), vec![]).await.is_err());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_failed_statement_leaves_the_transaction_usable() {
        let dir = tempfile::tempdir().unwrap();
        let db = open(&dir).await;
        let txs = SqlTransactions::default();
        let tx = txs.begin(&db).await.unwrap();
        assert!(txs
            .run(tx, "SELECT * FROM nope".into(), vec![])
            .await
            .is_err());
        txs.run(tx, INSERT_WS.into(), vec![json!("a"), json!("A")])
            .await
            .unwrap();
        txs.finish(tx, true).await.unwrap();
        assert_eq!(names(&db).await, vec!["A"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn transactions_take_turns_on_the_writer() {
        let dir = tempfile::tempdir().unwrap();
        let db = std::sync::Arc::new(open(&dir).await);
        let txs = std::sync::Arc::new(SqlTransactions::default());
        let first = txs.begin(&db).await.unwrap();
        // the second begin waits until the first has finished
        let (db2, txs2) = (db.clone(), txs.clone());
        let second = tokio::spawn(async move { txs2.begin(&db2).await.unwrap() });
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            !second.is_finished(),
            "the writer must be held by the first"
        );
        txs.run(first, INSERT_WS.into(), vec![json!("a"), json!("A")])
            .await
            .unwrap();
        txs.finish(first, true).await.unwrap();
        let second = second.await.unwrap();
        txs.run(second, INSERT_WS.into(), vec![json!("b"), json!("B")])
            .await
            .unwrap();
        txs.finish(second, true).await.unwrap();
        assert_eq!(names(&db).await, vec!["A", "B"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_failed_commit_rolls_back_and_frees_the_writer() {
        let dir = tempfile::tempdir().unwrap();
        let db = open(&dir).await;
        let txs = SqlTransactions::default();
        let tx = txs.begin(&db).await.unwrap();
        // a client in a workspace that does not exist: the foreign key is
        // deferred, so it fails only at COMMIT
        txs.run(
            tx,
            "INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at) \
             VALUES ('c', 'missing', 'C', '#000000', 'now', 'now')"
                .into(),
            vec![],
        )
        .await
        .unwrap();
        assert!(txs.finish(tx, true).await.is_err());
        // the writer is free and the database is clean
        let next = txs.begin(&db).await.unwrap();
        let count = txs
            .run(next, "SELECT count(*) AS n FROM clients".into(), vec![])
            .await
            .unwrap();
        assert_eq!(count.rows[0]["n"], json!(0));
        txs.finish(next, false).await.unwrap();
    }
}
