//! The local record of changes the server refused for good.
//!
//! Once the connector completes a batch, the next checkpoint makes this
//! device agree with the server: a refused insert is deleted, a refused edit
//! rolled back (see "Rejected changes" in docs/sync.md). A row in
//! `sync_rejections` is then the only copy of what was lost — the operation's
//! own data, and a snapshot of the whole local row taken *before* the batch
//! was completed, because afterwards the row no longer holds those values.
//!
//! `sync_rejections` is not a synced table: no CRUD triggers, so recording a
//! rejection never queues an upload.

use powersync::{CrudEntry, UpdateType};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension as _};
use sea_query::{Expr, ExprTrait, Order, Query};
use serde::Serialize;
use serde_json::Value as JsonValue;

use super::schema::{table_columns, SYNCED_TABLES};
use crate::db::sql;

/// The column every synced table carries for server fields this build does
/// not know. It is not the user's data, so a snapshot leaves it out.
const EXTRA_COLUMN: &str = "_extra";

/// One refused change, as the UI lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rejection {
    pub id: i64,
    pub table_name: String,
    pub row_id: String,
    pub op: String,
    /// The operation's columns, JSON.
    pub data: Option<String>,
    /// The row as this device has it when the rejection arrives, JSON;
    /// `None` when the row no longer existed locally (a refused delete, say).
    pub local_row: Option<String>,
    pub code: i64,
    pub reason: String,
    pub rejected_at: String,
    pub dismissed_at: Option<String>,
}

/// `PUT`, `PATCH` or `DELETE`: the name the protocol and this table use.
pub fn op_name(op: &UpdateType) -> &'static str {
    match op {
        UpdateType::Put => "PUT",
        UpdateType::Patch => "PATCH",
        UpdateType::Delete => "DELETE",
    }
}

/// Records each refused entry with its code and reason, and a snapshot of the
/// row as this device has it when the rejection arrives. The caller runs this
/// in a savepoint and **before** completing the batch.
///
/// An entry already recorded and not yet dismissed — same table, row, op and
/// data — is skipped. That is the crash case: the app died between recording
/// and `complete()`, so the same batch is uploaded, refused and recorded again
/// on the next launch.
pub fn record(conn: &Connection, rejected: &[(&CrudEntry, u16, String)]) -> Result<(), String> {
    let mut rows = Vec::with_capacity(rejected.len());
    for (entry, code, reason) in rejected {
        let local_row = snapshot_row(conn, &entry.table, &entry.id)?;
        rows.push((*entry, *code, reason.clone(), local_row));
    }
    record_with_snapshots(conn, &rows)
}

/// One refused entry with its code, reason, and the local row as it was
/// when the refusal happened (see [`snapshot_row`]).
pub type SnapshottedRejection<'a> = (&'a CrudEntry, u16, String, Option<String>);

/// [`record`], with the snapshots taken by the caller — for a caller that has
/// to take them before the rows go away and record afterwards (a rebuild
/// drops `sync_rejections` along with the rows).
pub fn record_with_snapshots(
    conn: &Connection,
    rejected: &[SnapshottedRejection<'_>],
) -> Result<(), String> {
    #[cfg(test)]
    if test_hooks::FAIL_RECORDING.with(|n| n.replace(n.get().saturating_sub(1)) > 0) {
        return Err("recording failed (injected by a test)".into());
    }
    let rejected_at = crate::db::now_iso();
    let mut insert = conn
        .prepare(
            "INSERT INTO sync_rejections \
             (table_name, row_id, op, data, local_row, code, reason, rejected_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        )
        .map_err(|e| e.to_string())?;
    let mut already = conn
        .prepare(
            "SELECT 1 FROM sync_rejections WHERE dismissed_at IS NULL \
             AND table_name = ?1 AND row_id = ?2 AND op = ?3 AND data IS ?4",
        )
        .map_err(|e| e.to_string())?;
    for (entry, code, reason, local_row) in rejected {
        let data = entry
            .data
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())?;
        let op = op_name(&entry.update_type);
        if already
            .exists(params![entry.table, entry.id, op, data])
            .map_err(|e| e.to_string())?
        {
            continue;
        }
        insert
            .execute(params![
                entry.table,
                entry.id,
                op,
                data,
                local_row,
                code,
                reason,
                rejected_at,
            ])
            .map_err(|e| format!("recording a rejected {} on {}: {e}", entry.table, entry.id))?;
    }
    Ok(())
}

/// Newest first. Dismissed ones only when asked for.
pub fn list(conn: &Connection, include_dismissed: bool) -> Result<Vec<Rejection>, String> {
    let mut select = Query::select();
    select
        .columns([
            "id",
            "table_name",
            "row_id",
            "op",
            "data",
            "local_row",
            "code",
            "reason",
            "rejected_at",
            "dismissed_at",
        ])
        .from("sync_rejections")
        .order_by("id", Order::Desc);
    if !include_dismissed {
        select.and_where(Expr::col("dismissed_at").is_null());
    }
    let (sql, params) = sql::build(&select)?;
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params_from_iter(params), |r| {
            Ok(Rejection {
                id: r.get(0)?,
                table_name: r.get(1)?,
                row_id: r.get(2)?,
                op: r.get(3)?,
                data: r.get(4)?,
                local_row: r.get(5)?,
                code: r.get(6)?,
                reason: r.get(7)?,
                rejected_at: r.get(8)?,
                dismissed_at: r.get(9)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// Marks one as seen. Dismissing it again keeps the first time; an id that
/// does not exist is an error.
pub fn dismiss(conn: &Connection, id: i64) -> Result<(), String> {
    let exists = conn
        .query_row("SELECT 1 FROM sync_rejections WHERE id = ?1", [id], |_| {
            Ok(())
        })
        .optional()
        .map_err(|e| e.to_string())?
        .is_some();
    if !exists {
        return Err(format!("no rejected change with id {id}"));
    }
    conn.execute(
        "UPDATE sync_rejections SET dismissed_at = ?2 WHERE id = ?1 AND dismissed_at IS NULL",
        params![id, crate::db::now_iso()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// How a restore refuses a row whose parent is not here: `PARENT_MISSING:<parent table>`.
pub const PARENT_MISSING: &str = "PARENT_MISSING";
/// How a restore refuses a rejection that holds no snapshot of its row.
pub const NOTHING_TO_RESTORE: &str = "NOTHING_TO_RESTORE";
const RESTORE_SAVEPOINT: &str = "sync_restore";

/// Puts the row a rejection is about back on this device as its snapshot
/// has it — a local write like any other, so the CRUD triggers queue it for
/// upload, and the row as it last was here reaches the server after all. A
/// row still here takes the snapshot's values; one that is gone is inserted.
/// Columns the snapshot names that this build's table does not have (it
/// came from an older build) are left out.
///
/// Every undismissed rejection of the same row is dismissed with it: the
/// snapshot is the row as it last was, which holds all their changes.
///
/// Refuses a rejection without a snapshot ([`NOTHING_TO_RESTORE`]: a refused
/// delete, say, whose row is still here), and one whose parent row is not on
/// this device ([`PARENT_MISSING`]`:<table>`): restore the parent's own
/// rejection first. All or nothing, in a savepoint.
pub fn restore(conn: &Connection, id: i64) -> Result<(), String> {
    let found = conn
        .query_row(
            "SELECT table_name, row_id, local_row FROM sync_rejections WHERE id = ?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((table, row_id, local_row)) = found else {
        return Err(format!("no rejected change with id {id}"));
    };
    let Some(table) = SYNCED_TABLES.iter().copied().find(|t| *t == table) else {
        return Err(NOTHING_TO_RESTORE.into());
    };
    let snapshot = match local_row.as_deref().map(serde_json::from_str::<JsonValue>) {
        Some(Ok(JsonValue::Object(map))) => map,
        _ => return Err(NOTHING_TO_RESTORE.into()),
    };
    // Only names from the schema ever reach the SQL: the snapshot's keys are
    // kept where this build's table has a column of that name.
    let known = table_columns(table);
    let fields: Vec<(&str, rusqlite::types::Value)> = snapshot
        .iter()
        .filter(|(name, _)| known.iter().any(|k| k == *name))
        .filter(|(name, _)| *name != EXTRA_COLUMN && *name != "id")
        .map(|(name, value)| (name.as_str(), bindable(value)))
        .collect();
    crate::db::with_savepoint(conn, RESTORE_SAVEPOINT, || {
        for (_, column, parent) in FOREIGN_KEYS.iter().filter(|(child, _, _)| *child == table) {
            let Some(value) = snapshot.get(*column).and_then(JsonValue::as_str) else {
                continue;
            };
            if !row_exists(conn, parent, value)? {
                return Err(format!("{PARENT_MISSING}:{parent}"));
            }
        }
        if row_exists(conn, table, &row_id)? {
            if !fields.is_empty() {
                let sets = fields
                    .iter()
                    .enumerate()
                    .map(|(i, (name, _))| format!("{name} = ?{}", i + 1))
                    .collect::<Vec<_>>()
                    .join(", ");
                let mut params: Vec<rusqlite::types::Value> =
                    fields.iter().map(|(_, v)| v.clone()).collect();
                params.push(rusqlite::types::Value::Text(row_id.clone()));
                conn.execute(
                    &format!("UPDATE {table} SET {sets} WHERE id = ?{}", fields.len() + 1),
                    params_from_iter(params),
                )
                .map_err(|e| format!("restoring {table} {row_id}: {e}"))?;
            }
        } else {
            let names = std::iter::once("id")
                .chain(fields.iter().map(|(name, _)| *name))
                .collect::<Vec<_>>()
                .join(", ");
            let marks = (1..=fields.len() + 1)
                .map(|i| format!("?{i}"))
                .collect::<Vec<_>>()
                .join(", ");
            let mut params = vec![rusqlite::types::Value::Text(row_id.clone())];
            params.extend(fields.iter().map(|(_, v)| v.clone()));
            conn.execute(
                &format!("INSERT INTO {table} ({names}) VALUES ({marks})"),
                params_from_iter(params),
            )
            .map_err(|e| format!("restoring {table} {row_id}: {e}"))?;
        }
        conn.execute(
            "UPDATE sync_rejections SET dismissed_at = ?1              WHERE dismissed_at IS NULL AND table_name = ?2 AND row_id = ?3",
            params![crate::db::now_iso(), table, row_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
}

/// Whether `table` (one of the schema's own names) holds the row `id`.
fn row_exists(conn: &Connection, table: &str, id: &str) -> Result<bool, String> {
    conn.query_row(
        &format!("SELECT 1 FROM {table} WHERE id = ?1"),
        [id],
        |_| Ok(()),
    )
    .optional()
    .map(|found| found.is_some())
    .map_err(|e| e.to_string())
}

/// A JSON value as SQLite binds it: a boolean is 0 or 1, an object or array its JSON.
fn bindable(value: &JsonValue) -> rusqlite::types::Value {
    use rusqlite::types::Value as Sql;
    match value {
        JsonValue::Null => Sql::Null,
        JsonValue::Bool(b) => Sql::Integer(i64::from(*b)),
        JsonValue::Number(n) => n
            .as_i64()
            .map(Sql::Integer)
            .or_else(|| n.as_f64().map(Sql::Real))
            .unwrap_or(Sql::Null),
        JsonValue::String(s) => Sql::Text(s.clone()),
        other => Sql::Text(other.to_string()),
    }
}

/// Dismisses every change a sign-out kept in the list without sending it
/// (code `0`, `reason`) whose row is on this device: for "Upload and merge",
/// which has just queued every such row as it is now — so the change is
/// uploaded after all. A kept delete, whose row is gone, stays; so do the
/// ones a resync or a rebuild kept, whose edits the server's copy replaced.
/// Returns how many were dismissed.
pub fn dismiss_backfilled(conn: &Connection, reason: &str) -> Result<usize, String> {
    let now = crate::db::now_iso();
    let mut dismissed = 0;
    for table in SYNCED_TABLES {
        // `table` is one of the schema's own names.
        let update = Query::update()
            .table("sync_rejections")
            .value("dismissed_at", now.as_str())
            .and_where(Expr::col("dismissed_at").is_null())
            .and_where(Expr::col("code").eq(0))
            .and_where(Expr::col("reason").eq(reason))
            .and_where(Expr::col("table_name").eq(table))
            .and_where(
                Expr::col("row_id").in_subquery(Query::select().column("id").from(table).take()),
            )
            .to_owned();
        let (sql, params) = sql::build(&update)?;
        dismissed += conn
            .execute(&sql, params_from_iter(params))
            .map_err(|e| e.to_string())?;
    }
    Ok(dismissed)
}

/// The code the API refuses an op with when another row already holds its
/// unique key (a tag given to a task on another device first).
pub const CONFLICT: u16 = 409;

/// Takes every insert the server refused as a [`CONFLICT`] off this device,
/// now, instead of leaving it to the next checkpoint. That checkpoint brings
/// the row that won, and applying it while the loser is still here trips the
/// same unique index locally: the checkpoint fails, and so does every one
/// after it, and the device never receives anything again.
///
/// The delete goes through the CRUD triggers like any other write, so
/// PowerSync still counts the row as changed here and the checkpoint puts
/// back whatever the server holds under that id — but the delete it queued
/// is dropped: the server never had the row. Only queue entries this call
/// created are dropped; the caller holds the writer, so nothing else can
/// have queued in between. Run it after [`record`] (which snapshots the row)
/// and in the same savepoint.
///
/// The row's local descendants go with it — a project's tasks, their
/// entries, … — or the savepoint could not be released: they would point at
/// a row that is gone, and the foreign-key check refuses that. The server
/// would refuse them anyway ("its parent is missing"), but not every queued
/// op of theirs would come back refused — an edit of a row it never had is
/// merely ignored — so each is recorded here, as it is now
/// ([`PARENT_REFUSED`]), and every op still queued for it is dropped:
/// nothing of the subtree is uploaded, and nothing is lost unrecorded. A
/// descendant refused in this same batch is recorded by the caller already.
pub fn withdraw_conflicts(
    conn: &Connection,
    rejected: &[(&CrudEntry, u16, String)],
) -> Result<(), String> {
    let conflicts: Vec<&CrudEntry> = rejected
        .iter()
        .filter(|(entry, code, _)| {
            *code == CONFLICT && matches!(entry.update_type, UpdateType::Put)
        })
        .filter(|(entry, _, _)| SYNCED_TABLES.contains(&entry.table.as_str()))
        .map(|(entry, _, _)| *entry)
        .collect();
    if conflicts.is_empty() {
        return Ok(());
    }
    let queued_before: i64 = conn
        .query_row("SELECT coalesce(max(id), 0) FROM ps_crud", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    for entry in conflicts {
        // `entry.table` is one of SYNCED_TABLES, checked above.
        let table = SYNCED_TABLES
            .iter()
            .find(|t| **t == entry.table)
            .copied()
            .unwrap_or_default();
        let subtree = with_descendants(conn, table, &entry.id)?;
        let answered = |table: &str, id: &str| {
            rejected
                .iter()
                .any(|(e, _, _)| e.table == table && e.id == id)
        };
        for (child_table, child_id) in subtree.iter().skip(1) {
            if answered(child_table, child_id) {
                continue;
            }
            record_descendant(conn, child_table, child_id)?;
            conn.execute(
                "DELETE FROM ps_crud WHERE json_extract(data, '$.type') = ?1 AND json_extract(data, '$.id') = ?2",
                params![child_table, child_id],
            )
            .map_err(|e| e.to_string())?;
        }
        // Children before their parents: the reverse of the order found.
        for (table, id) in subtree.iter().rev() {
            let delete = Query::delete()
                .from_table(*table)
                .and_where(Expr::col("id").eq(id.as_str()))
                .to_owned();
            let (sql, params) = sql::build(&delete)?;
            conn.execute(&sql, params_from_iter(params))
                .map_err(|e| format!("removing the refused {} {}: {e}", entry.table, entry.id))?;
        }
    }
    conn.execute("DELETE FROM ps_crud WHERE id > ?1", [queued_before])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// `(table, foreign-key column, parent table)` for every foreign key the
/// schema declares between synced tables (`src/storage/schema.sql`).
const FOREIGN_KEYS: [(&str, &str, &str); 23] = [
    ("clients", "workspace_id", "workspaces"),
    ("client_goals", "client_id", "clients"),
    ("projects", "workspace_id", "workspaces"),
    ("projects", "client_id", "clients"),
    ("tasks", "project_id", "projects"),
    ("tasks", "parent_id", "tasks"),
    ("time_entries", "task_id", "tasks"),
    ("task_links", "task_id", "tasks"),
    ("tags", "workspace_id", "workspaces"),
    ("task_tags", "task_id", "tasks"),
    ("task_tags", "tag_id", "tags"),
    ("task_fields", "workspace_id", "workspaces"),
    ("task_fields", "client_id", "clients"),
    ("task_fields", "project_id", "projects"),
    ("task_field_values", "task_id", "tasks"),
    ("task_field_values", "field_id", "task_fields"),
    ("saved_views", "workspace_id", "workspaces"),
    ("invoice_exports", "client_id", "clients"),
    ("agent_work", "task_id", "tasks"),
    ("agent_work", "project_id", "projects"),
    ("notes", "workspace_id", "workspaces"),
    ("notes", "client_id", "clients"),
    ("notes", "project_id", "projects"),
];

/// Why a refused insert's local descendant is recorded.
pub const PARENT_REFUSED: &str = "its parent was refused";

/// Records one descendant of a refused insert: code [`CONFLICT`], the row as
/// it is now, and no op data — it is the whole row that is lost here.
fn record_descendant(conn: &Connection, table: &str, id: &str) -> Result<(), String> {
    let entry = CrudEntry {
        client_id: 0,
        transaction_id: 0,
        update_type: UpdateType::Put,
        table: table.to_string(),
        id: id.to_string(),
        metadata: None,
        data: None,
        previous_values: None,
    };
    let local_row = snapshot_row(conn, table, id)?;
    record_with_snapshots(
        conn,
        &[(&entry, CONFLICT, PARENT_REFUSED.to_string(), local_row)],
    )
}

/// The row `id` of `table` and every row pointing at it, all the way down,
/// the row itself first and every parent before its children. Every name
/// comes from [`FOREIGN_KEYS`].
fn with_descendants(
    conn: &Connection,
    table: &'static str,
    id: &str,
) -> Result<Vec<(&'static str, String)>, String> {
    let mut pending = vec![(table, id.to_string())];
    let mut ordered: Vec<(&'static str, String)> = Vec::new();
    while let Some((table, id)) = pending.pop() {
        if ordered.iter().any(|(t, i)| *t == table && *i == id) {
            continue; // a `parent_id` cycle
        }
        for (child, column, _) in FOREIGN_KEYS
            .iter()
            .filter(|(_, _, parent)| *parent == table)
        {
            let children = Query::select()
                .column("id")
                .from(*child)
                .and_where(Expr::col(*column).eq(id.as_str()))
                .to_owned();
            let (sql, params) = sql::build(&children)?;
            let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
            let ids = stmt
                .query_map(params_from_iter(params), |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            pending.extend(ids.into_iter().map(|child_id| (*child, child_id)));
        }
        ordered.push((table, id));
    }
    Ok(ordered)
}

/// The row `id` of `table` as a JSON object of all its columns but `_extra`,
/// or `None` when there is no such row — or no such synced table, which a
/// rejection is still recorded for rather than failing the whole batch.
pub fn snapshot_row(conn: &Connection, table: &str, id: &str) -> Result<Option<String>, String> {
    // Only names from the schema ever reach the SQL; `table` is checked
    // against the synced tables first. Plain SQL, not `sea_query`, for the
    // same reason as the back-fill's: `json_object` over a generated column
    // list would be one custom function call with every argument spelled out.
    if !SYNCED_TABLES.contains(&table) {
        return Ok(None);
    }
    let pairs = table_columns(table)
        .into_iter()
        .filter(|column| column != EXTRA_COLUMN)
        .map(|column| format!("'{column}', {column}"))
        .collect::<Vec<_>>()
        .join(", ");
    conn.query_row(
        &format!("SELECT json_object({pairs}) FROM {table} WHERE id = ?1"),
        [id],
        |r| r.get(0),
    )
    .optional()
    .map_err(|e| e.to_string())
}

/// A failure a test can inject into [`record_with_snapshots`], on the
/// thread the test runs on (a `current_thread` runtime runs the database
/// work there too).
#[cfg(test)]
pub mod test_hooks {
    thread_local! {
        /// How many of the next calls fail.
        pub static FAIL_RECORDING: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{self, Opened};
    use crate::test_rows::{self as rows, text};
    use serde_json::{json, Value};

    async fn open_db() -> (tempfile::TempDir, Opened) {
        let dir = tempfile::tempdir().unwrap();
        let opened = db::open(dir.path().join("z.db")).await.unwrap();
        (dir, opened)
    }

    #[tokio::test]
    async fn the_foreign_keys_are_every_one_the_schema_declares() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let mut declared: Vec<(String, String, String)> = Vec::new();
        for table in crate::sync::schema::SYNCED_TABLES {
            let mut stmt = conn
                .prepare("SELECT \"from\", \"table\" FROM pragma_foreign_key_list(?1)")
                .unwrap();
            let keys = stmt
                .query_map([table], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .unwrap();
            for key in keys {
                let (column, parent) = key.unwrap();
                if crate::sync::schema::SYNCED_TABLES.contains(&parent.as_str()) {
                    declared.push((table.to_string(), column, parent));
                }
            }
        }
        let mut listed: Vec<(String, String, String)> = FOREIGN_KEYS
            .iter()
            .map(|(t, c, p)| (t.to_string(), c.to_string(), p.to_string()))
            .collect();
        declared.sort();
        listed.sort();
        assert_eq!(listed, declared);
    }

    /// A workspace with a rate, so a snapshot shows a non-default value.
    fn workspace(conn: &Connection, name: &str) -> String {
        rows::insert(
            conn,
            "workspaces",
            &[
                ("name", text(name)),
                ("hourly_rate_cents", rusqlite::types::Value::Integer(9000)),
            ],
        )
    }

    fn insert(conn: &Connection, table: &str, row_id: &str, reason: &str) -> i64 {
        conn.execute(
            "INSERT INTO sync_rejections (table_name, row_id, op, code, reason, rejected_at) \
             VALUES (?1, ?2, 'PATCH', 400, ?3, 't')",
            params![table, row_id, reason],
        )
        .unwrap();
        conn.last_insert_rowid()
    }

    /// A queued edit of workspace `w1`, read back the way the connector gets it.
    async fn queued_edit(conn: &Connection) -> CrudEntry {
        let ws = workspace(conn, "before");
        crate::sync::triggers::install(conn).unwrap();
        conn.execute(
            "UPDATE workspaces SET name = 'refused' WHERE id = ?1",
            [&ws],
        )
        .unwrap();
        let data: String = conn
            .query_row(
                "SELECT data FROM ps_crud ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let v: serde_json::Value = serde_json::from_str(&data).unwrap();
        CrudEntry {
            client_id: 1,
            transaction_id: 1,
            update_type: UpdateType::Patch,
            table: "workspaces".into(),
            id: ws,
            metadata: None,
            data: v["data"].as_object().cloned(),
            previous_values: None,
        }
    }

    #[tokio::test]
    async fn recording_the_same_entry_twice_keeps_one_row() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let entry = queued_edit(&conn).await;

        record(&conn, &[(&entry, 400, "bad".into())]).unwrap();
        // The app crashed before complete(): the same batch is refused again.
        record(&conn, &[(&entry, 400, "bad".into())]).unwrap();

        assert_eq!(list(&conn, true).unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_dismissed_or_different_rejection_is_recorded_again() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let entry = queued_edit(&conn).await;
        record(&conn, &[(&entry, 400, "bad".into())]).unwrap();
        let first = list(&conn, false).unwrap()[0].id;
        dismiss(&conn, first).unwrap();

        // Dismissed: the same refusal again is news.
        record(&conn, &[(&entry, 400, "bad".into())]).unwrap();
        // Different data for the same row is a different change.
        let mut other = queued_edit_clone(&entry);
        other.data = Some(
            serde_json::json!({ "name": "another" })
                .as_object()
                .unwrap()
                .clone(),
        );
        record(&conn, &[(&other, 400, "bad".into())]).unwrap();

        assert_eq!(list(&conn, true).unwrap().len(), 3);
        assert_eq!(list(&conn, false).unwrap().len(), 2);
    }

    fn queued_edit_clone(entry: &CrudEntry) -> CrudEntry {
        CrudEntry {
            client_id: entry.client_id,
            transaction_id: entry.transaction_id,
            update_type: UpdateType::Patch,
            table: entry.table.clone(),
            id: entry.id.clone(),
            metadata: entry.metadata.clone(),
            data: entry.data.clone(),
            previous_values: None,
        }
    }

    #[tokio::test]
    async fn snapshot_row_has_every_column_but_extra() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let ws = workspace(&conn, "Kunde A");

        let snapshot: Value =
            serde_json::from_str(&snapshot_row(&conn, "workspaces", &ws).unwrap().unwrap())
                .unwrap();
        let keys: Vec<String> = snapshot.as_object().unwrap().keys().cloned().collect();
        let mut expected = table_columns("workspaces");
        expected.retain(|c| c != "_extra");
        let mut sorted_keys = keys.clone();
        sorted_keys.sort();
        expected.sort();
        assert_eq!(sorted_keys, expected);
        assert_eq!(snapshot["id"], json!(ws));
        assert_eq!(snapshot["name"], json!("Kunde A"));
        assert_eq!(snapshot["hourly_rate_cents"], json!(9000));
    }

    #[tokio::test]
    async fn snapshot_row_of_a_missing_row_or_an_unsynced_table_is_none() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        assert_eq!(snapshot_row(&conn, "workspaces", "gone").unwrap(), None);
        assert_eq!(snapshot_row(&conn, "sync_rejections", "1").unwrap(), None);
        assert_eq!(
            snapshot_row(&conn, "workspaces; DROP TABLE tasks", "1").unwrap(),
            None
        );
    }

    #[tokio::test]
    async fn list_is_newest_first_and_hides_dismissed_unless_asked() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let first = insert(&conn, "tasks", "t1", "first");
        let second = insert(&conn, "tasks", "t2", "second");

        let all = list(&conn, false).unwrap();
        assert_eq!(
            all.iter().map(|r| r.id).collect::<Vec<_>>(),
            vec![second, first]
        );

        dismiss(&conn, first).unwrap();
        let open = list(&conn, false).unwrap();
        assert_eq!(open.iter().map(|r| r.id).collect::<Vec<_>>(), vec![second]);
        let with_dismissed = list(&conn, true).unwrap();
        assert_eq!(with_dismissed.len(), 2);
        assert!(with_dismissed[1].dismissed_at.is_some());
        assert_eq!(with_dismissed[0].dismissed_at, None);
    }

    #[tokio::test]
    async fn dismissing_twice_keeps_the_first_time_and_an_unknown_id_is_an_error() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let id = insert(&conn, "tasks", "t1", "r");
        conn.execute(
            "UPDATE sync_rejections SET dismissed_at = '2026-01-01T00:00:00.000Z' WHERE id = ?1",
            [id],
        )
        .unwrap();
        dismiss(&conn, id).unwrap();
        assert_eq!(
            list(&conn, true).unwrap()[0].dismissed_at.as_deref(),
            Some("2026-01-01T00:00:00.000Z")
        );
        assert!(dismiss(&conn, id + 100).is_err());
    }

    fn kept(conn: &Connection, table: &str, row_id: &str, local_row: Option<&str>) -> i64 {
        conn.execute(
            "INSERT INTO sync_rejections              (table_name, row_id, op, code, reason, rejected_at, local_row)              VALUES (?1, ?2, 'PUT', 0, 'schema-update', 't', ?3)",
            params![table, row_id, local_row],
        )
        .unwrap();
        conn.last_insert_rowid()
    }

    /// `(op, table, id)` of every queued change, oldest first.
    fn queued(conn: &Connection) -> Vec<(String, String, String)> {
        conn.prepare(
            "SELECT json_extract(data, '$.op'), json_extract(data, '$.type'),              json_extract(data, '$.id') FROM ps_crud ORDER BY id",
        )
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
    }

    fn name_of(conn: &Connection, ws: &str) -> String {
        conn.query_row("SELECT name FROM workspaces WHERE id = ?1", [ws], |r| {
            r.get(0)
        })
        .unwrap()
    }

    #[tokio::test]
    async fn restore_puts_a_missing_row_back_from_its_snapshot_and_queues_it() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let ws = workspace(&conn, "Kunde A");
        // the snapshot of an older build, with a column this one does not have
        let mut row: serde_json::Map<String, Value> =
            serde_json::from_str(&snapshot_row(&conn, "workspaces", &ws).unwrap().unwrap())
                .unwrap();
        row.insert("old_column".into(), json!("ignored"));
        let snapshot = Value::Object(row).to_string();
        conn.execute("DELETE FROM workspaces WHERE id = ?1", [&ws])
            .unwrap();
        crate::sync::triggers::install(&conn).unwrap();
        kept(&conn, "workspaces", &ws, Some(&snapshot));
        let newest = kept(&conn, "workspaces", &ws, Some(&snapshot));

        restore(&conn, newest).unwrap();

        assert_eq!(name_of(&conn, &ws), "Kunde A");
        assert_eq!(
            queued(&conn),
            vec![("PUT".to_string(), "workspaces".to_string(), ws.clone())]
        );
        assert!(list(&conn, false).unwrap().is_empty());
        assert_eq!(list(&conn, true).unwrap().len(), 2);
    }

    #[tokio::test]
    async fn restore_gives_a_row_still_here_the_snapshots_values() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        let ws = workspace(&conn, "before");
        let snapshot = snapshot_row(&conn, "workspaces", &ws).unwrap().unwrap();
        conn.execute("UPDATE workspaces SET name = 'now' WHERE id = ?1", [&ws])
            .unwrap();
        crate::sync::triggers::install(&conn).unwrap();
        let id = kept(&conn, "workspaces", &ws, Some(&snapshot));

        restore(&conn, id).unwrap();

        assert_eq!(name_of(&conn, &ws), "before");
        assert_eq!(
            queued(&conn),
            vec![("PATCH".to_string(), "workspaces".to_string(), ws.clone())]
        );
        assert!(list(&conn, false).unwrap().is_empty());
    }

    #[tokio::test]
    async fn restore_refuses_without_a_snapshot_an_unknown_id_or_a_missing_parent() {
        let (_dir, opened) = open_db().await;
        let conn = opened.db.writer().await.unwrap();
        crate::sync::triggers::install(&conn).unwrap();
        let bare = kept(&conn, "workspaces", "w9", None);
        assert_eq!(restore(&conn, bare).unwrap_err(), NOTHING_TO_RESTORE);
        assert!(restore(&conn, bare + 100)
            .unwrap_err()
            .contains("no rejected change"));

        let orphan = kept(
            &conn,
            "projects",
            "p1",
            Some(r#"{"id":"p1","name":"P","workspace_id":"gone","client_id":null}"#),
        );
        assert_eq!(
            restore(&conn, orphan).unwrap_err(),
            format!("{PARENT_MISSING}:workspaces")
        );
        assert!(!row_exists(&conn, "projects", "p1").unwrap());
        assert_eq!(list(&conn, false).unwrap().len(), 2);
        assert!(queued(&conn).is_empty());
    }

    #[test]
    fn a_rejection_serialises_in_camel_case_for_the_ui() {
        let r = Rejection {
            id: 1,
            table_name: "tasks".into(),
            row_id: "t1".into(),
            op: "PATCH".into(),
            data: None,
            local_row: None,
            code: 400,
            reason: "bad".into(),
            rejected_at: "t".into(),
            dismissed_at: None,
        };
        let v = serde_json::to_value(&r).unwrap();
        assert_eq!(v["tableName"], "tasks");
        assert_eq!(v["rowId"], "t1");
        assert_eq!(v["localRow"], Value::Null);
        assert_eq!(v["rejectedAt"], "t");
    }
}
