//! The PowerSync schema the local database is opened with.
//!
//! Every synced table is a `RawTable`: Knorky owns its tables (schema.sql and
//! the migrations), PowerSync only reads and writes rows through the
//! statements declared here. The column lists are read from schema.sql
//! itself, so adding a column there cannot leave the sync schema behind.

use std::collections::HashMap;
use std::sync::OnceLock;

use powersync::schema::{
    PendingStatement, PendingStatementValue, RawTable, RawTableSchema, Schema, TableOptions,
};
use rusqlite::Connection;

/// Every table that syncs, parents before children. Order matters to the
/// back-fill. `schema_lists_exactly_the_synced_tables` fails when a
/// table is added to schema.sql and not here.
pub const SYNCED_TABLES: [&str; 19] = [
    "workspaces",
    "clients",
    "client_goals",
    "projects",
    "tasks",
    "time_entries",
    "task_links",
    "tags",
    "task_tags",
    "task_fields",
    "task_field_values",
    "saved_views",
    "invoice_exports",
    "breaks",
    "working_days",
    "agent_work",
    "account_settings",
    "dashboard_widgets",
    "notes",
];

/// The local-only column holding server columns this build does not know.
/// Never uploaded, never diffed.
const EXTRA_COLUMN: &str = "_extra";

/// One column of a synced table, as `pragma_table_info` reports it.
struct ColumnInfo {
    name: String,
    /// The `DEFAULT` expression as written in schema.sql, if any.
    default: Option<String>,
}

/// The columns of every synced table, read once from schema.sql.
fn columns_by_table() -> &'static HashMap<String, Vec<ColumnInfo>> {
    static COLUMNS: OnceLock<HashMap<String, Vec<ColumnInfo>>> = OnceLock::new();
    COLUMNS.get_or_init(|| {
        read_columns().expect("schema.sql must apply to an empty in-memory database")
    })
}

fn read_columns() -> Result<HashMap<String, Vec<ColumnInfo>>, rusqlite::Error> {
    let mem = Connection::open_in_memory()?;
    mem.execute_batch(crate::db::SCHEMA)?;
    let mut stmt =
        mem.prepare("SELECT name, dflt_value FROM pragma_table_info(?1) ORDER BY cid")?;
    let mut by_table = HashMap::new();
    for table in SYNCED_TABLES {
        let columns = stmt
            .query_map([table], |r| {
                Ok(ColumnInfo {
                    name: r.get(0)?,
                    default: r.get(1)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        by_table.insert(table.to_string(), columns);
    }
    Ok(by_table)
}

fn columns_of(table: &str) -> &'static [ColumnInfo] {
    columns_by_table()
        .get(table)
        .map(Vec::as_slice)
        .unwrap_or_else(|| panic!("{table} is not a synced table"))
}

/// The table's columns from schema.sql, in order, including `id` and `_extra`.
///
/// Panics for a table that is not in `SYNCED_TABLES`: that is a programming
/// error, not a runtime condition.
pub fn table_columns(table: &str) -> Vec<String> {
    columns_of(table).iter().map(|c| c.name.clone()).collect()
}

/// The columns a server row fills: all but `id` and `_extra`.
fn synced_columns(table: &str) -> Vec<&'static ColumnInfo> {
    columns_of(table)
        .iter()
        .filter(|c| c.name != "id" && c.name != EXTRA_COLUMN)
        .collect()
}

/// The columns a server row fills, each with schema.sql's default, if any.
pub(crate) fn synced_column_defaults(table: &str) -> Vec<(String, Option<String>)> {
    synced_columns(table)
        .into_iter()
        .map(|c| (c.name.clone(), c.default.clone()))
        .collect()
}

/// Applies a server row. `ON CONFLICT DO UPDATE`, never `INSERT OR REPLACE`:
/// REPLACE deletes first, and the delete fires `ON DELETE CASCADE`. A column
/// the row lacks (an older server) falls back to schema.sql's default. Every
/// server column this build does not name lands in `_extra`.
fn put_statement(table: &str) -> PendingStatement {
    let cols = synced_columns(table);
    let names = cols
        .iter()
        .map(|c| c.name.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let values = cols
        .iter()
        .map(|c| match &c.default {
            Some(default) => format!("COALESCE(?, {default})"),
            None => "?".to_string(),
        })
        .collect::<Vec<_>>()
        .join(", ");
    let sets = cols
        .iter()
        .map(|c| format!("{0} = excluded.{0}", c.name))
        .collect::<Vec<_>>()
        .join(", ");

    let mut params = vec![PendingStatementValue::Id];
    params.extend(
        cols.iter()
            .map(|c| PendingStatementValue::Column(c.name.clone().into())),
    );
    params.push(PendingStatementValue::Rest);

    PendingStatement {
        sql: format!(
            "INSERT INTO {table} (id, {names}, {EXTRA_COLUMN}) VALUES (?, {values}, ?) \
             ON CONFLICT(id) DO UPDATE SET {sets}, {EXTRA_COLUMN} = excluded.{EXTRA_COLUMN}"
        )
        .into(),
        params,
    }
}

/// The raw table PowerSync syncs `table` through.
pub fn raw_table(table: &str) -> RawTable {
    RawTable {
        name: table.to_string().into(),
        schema: Some(RawTableSchema {
            table_name: Some(table.to_string().into()),
            // `_extra` is local-only: never uploaded, never diffed.
            synced_columns: Some(
                synced_columns(table)
                    .iter()
                    .map(|c| c.name.clone().into())
                    .collect(),
            ),
            // A second guard: with `synced_columns` set, the UPDATE trigger's
            // WHEN clause already skips writes that change no synced column.
            options: TableOptions {
                ignore_empty_updates: true,
                ..Default::default()
            },
        }),
        put: Some(put_statement(table)),
        delete: Some(PendingStatement {
            sql: format!("DELETE FROM {table} WHERE id = ?").into(),
            params: vec![PendingStatementValue::Id],
        }),
        // powersync_clear must leave the user's rows alone: signing out keeps data.
        clear: None,
    }
}

/// The tables PowerSync syncs: one `RawTable` per entry in `SYNCED_TABLES`.
pub fn database_schema() -> Schema {
    Schema {
        tables: Vec::new(),
        raw_tables: SYNCED_TABLES.iter().map(|t| raw_table(t)).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use rusqlite::types::Value;

    #[test]
    fn schema_lists_exactly_the_synced_tables() {
        // Every CREATE TABLE in schema.sql except the local log is synced, and
        // SYNCED_TABLES names each once. Fails when someone adds a table.
        let mem = Connection::open_in_memory().unwrap();
        mem.execute_batch(crate::db::SCHEMA).unwrap();
        let mut tables: Vec<String> = mem
            .prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' \
                 AND name <> 'sync_rejections' ORDER BY name",
            )
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let mut listed: Vec<String> = SYNCED_TABLES.iter().map(|s| s.to_string()).collect();
        tables.sort();
        listed.sort();
        assert_eq!(tables, listed);
    }

    /// Columns a migration had to add to a table other tables point at:
    /// rebuilding it to put them before `_extra` would drop it while foreign
    /// keys are on (see migration 8), so `ALTER TABLE` puts them after.
    /// `notes` is added to the same way, so an older build can still open
    /// the file (migration 22).
    const ADDED_AFTER_EXTRA: &[(&str, &[&str])] = &[
        ("clients", &["sevdesk_contact_id", "easybill_customer_id"]),
        ("workspaces", &["in_daily_total"]),
        ("projects", &["default_task_type"]),
        (
            "tasks",
            &[
                "task_type",
                "due_date",
                "starred",
                "my_day",
                "number",
                "note_id",
            ],
        ),
        ("task_fields", &["client_id", "project_id"]),
        ("notes", &["pinned", "color"]),
        ("agent_work", &["working_until"]),
    ];

    #[test]
    fn table_columns_follow_schema_sql_from_id_to_extra() {
        for table in SYNCED_TABLES {
            let cols = table_columns(table);
            assert_eq!(cols.first().map(String::as_str), Some("id"), "{table}");
            let extra = cols.iter().position(|c| c == "_extra").expect("_extra");
            let after: Vec<&str> = cols[extra + 1..].iter().map(String::as_str).collect();
            let allowed = ADDED_AFTER_EXTRA
                .iter()
                .find(|(t, _)| *t == table)
                .map_or(&[][..], |(_, cols)| *cols);
            assert_eq!(after, allowed, "{table}");
        }
        assert_eq!(
            table_columns("task_tags"),
            vec!["id", "task_id", "tag_id", "_extra"]
        );
    }

    #[test]
    fn the_schema_declares_every_synced_table_and_validates() {
        let schema = database_schema();
        schema.validate().unwrap();
        assert!(schema.tables.is_empty());
        let names: Vec<&str> = schema.raw_tables.iter().map(|t| t.name.as_ref()).collect();
        assert_eq!(names, SYNCED_TABLES.to_vec());
        for t in &schema.raw_tables {
            let synced = t.schema.as_ref().unwrap().synced_columns.as_ref().unwrap();
            assert!(
                !synced.iter().any(|c| c == "id" || c == "_extra"),
                "{}",
                t.name
            );
            assert!(t.clear.is_none(), "{} must not clear rows", t.name);
        }
    }

    /// Run `table`'s put statement from `database_schema()` against `conn`, the
    /// way the sync client binds it: `Id` → `id`, `Column(c)` → the row's
    /// value or NULL when absent, `Rest` → `rest`.
    fn apply_put(
        conn: &Connection,
        table: &str,
        id: &str,
        row: &[(&str, Value)],
        rest: Option<&str>,
    ) {
        let schema = database_schema();
        let raw = schema.raw_tables.iter().find(|t| t.name == table).unwrap();
        let put = raw.put.as_ref().unwrap();
        let values: Vec<Value> = put
            .params
            .iter()
            .map(|p| match p {
                PendingStatementValue::Id => Value::Text(id.to_string()),
                PendingStatementValue::Column(c) => row
                    .iter()
                    .find(|(name, _)| *name == c.as_ref())
                    .map(|(_, v)| v.clone())
                    .unwrap_or(Value::Null),
                PendingStatementValue::Rest => {
                    rest.map_or(Value::Null, |r| Value::Text(r.to_string()))
                }
            })
            .collect();
        conn.execute(put.sql.as_ref(), rusqlite::params_from_iter(values))
            .unwrap();
    }

    fn text(s: &str) -> Value {
        Value::Text(s.to_string())
    }

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn the_put_statement_keeps_children_and_fills_extra() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        conn.execute_batch(
            "INSERT INTO workspaces (id, name, color, created_at, updated_at)
               VALUES ('w1', 'Old', '#000', 't0', 't0');
             INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at)
               VALUES ('c1', 'w1', 'Acme', '#111', 't0', 't0');
             INSERT INTO client_goals (id, client_id, minutes, created_at, updated_at)
               VALUES ('g1', 'c1', 60, 't0', 't0');",
        )
        .unwrap();

        let extra = r#"{"user_id":"u1","future":1}"#;
        apply_put(
            &conn,
            "workspaces",
            "w1",
            &[
                ("name", text("New")),
                ("color", text("#000")),
                ("created_at", text("t0")),
                ("updated_at", text("t1")),
            ],
            Some(extra),
        );
        // clients → client_goals is ON DELETE CASCADE: a put that deleted
        // before inserting would take the goal with it.
        apply_put(
            &conn,
            "clients",
            "c1",
            &[
                ("workspace_id", text("w1")),
                ("name", text("Acme 2")),
                ("color", text("#111")),
                ("created_at", text("t0")),
                ("updated_at", text("t1")),
            ],
            Some(extra),
        );

        assert_eq!(
            count(&conn, "SELECT count(*) FROM clients WHERE id = 'c1'"),
            1
        );
        assert_eq!(
            count(&conn, "SELECT count(*) FROM client_goals WHERE id = 'g1'"),
            1
        );
        let (name, got_extra): (String, String) = conn
            .query_row(
                "SELECT name, _extra FROM workspaces WHERE id = 'w1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(name, "New");
        assert_eq!(got_extra, extra);
        let client_name: String = conn
            .query_row("SELECT name FROM clients WHERE id = 'c1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(client_name, "Acme 2");
    }

    #[test]
    fn a_row_missing_defaulted_columns_takes_the_schema_default() {
        // An older server sends no `currency`, `icon`, `sort_order`, `archived`.
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        apply_put(
            &conn,
            "workspaces",
            "w2",
            &[
                ("name", text("WS")),
                ("color", text("#000")),
                ("created_at", text("t0")),
                ("updated_at", text("t0")),
            ],
            None,
        );
        let (icon, currency, sort_order, archived, extra): (String, String, i64, i64, Option<String>) =
            conn.query_row(
                "SELECT icon, currency, sort_order, archived, _extra FROM workspaces WHERE id = 'w2'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap();
        assert_eq!(
            (icon.as_str(), currency.as_str(), sort_order, archived),
            ("", "EUR", 0, 0)
        );
        assert_eq!(extra, None);
    }
}
