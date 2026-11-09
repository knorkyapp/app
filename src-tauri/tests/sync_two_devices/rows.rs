//! Local writes for the end-to-end test, as plain SQL.
//!
//! The app's own writes are built in the frontend (`src/storage/sql/`) and
//! cannot run here; what this test checks is what sync does with the rows
//! they leave, so it writes those rows directly. An edit writes only the
//! columns it names, plus `updated_at`, as the app's partial saves do.

use chrono::{SecondsFormat, Utc};
use rusqlite::types::Value;
use rusqlite::Connection;

pub fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn text(s: &str) -> Value {
    Value::Text(s.to_string())
}

/// A row in `table` with `cols`, a fresh id and both timestamps. Returns the id.
pub fn insert(conn: &Connection, table: &str, cols: &[(&str, Value)]) -> Result<String, String> {
    let id = uuid::Uuid::new_v4().to_string();
    insert_with_id(conn, table, &id, cols)?;
    Ok(id)
}

/// The same, with the id given — for rows whose id is derived.
pub fn insert_with_id(
    conn: &Connection,
    table: &str,
    id: &str,
    cols: &[(&str, Value)],
) -> Result<(), String> {
    let now = now();
    let mut row: Vec<(&str, Value)> = vec![("id", text(id))];
    // the two tables without timestamps
    if !matches!(table, "task_links" | "task_tags") {
        row.push(("created_at", text(&now)));
        row.push(("updated_at", text(&now)));
    }
    row.extend(cols.iter().cloned());
    let names: Vec<&str> = row.iter().map(|(c, _)| *c).collect();
    let marks = vec!["?"; row.len()].join(", ");
    conn.execute(
        &format!(
            "INSERT INTO {table} ({}) VALUES ({marks})",
            names.join(", ")
        ),
        rusqlite::params_from_iter(row.into_iter().map(|(_, v)| v)),
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Set `cols` on one row and move its `updated_at` on.
pub fn update(
    conn: &Connection,
    table: &str,
    id: &str,
    cols: &[(&str, Value)],
) -> Result<(), String> {
    let mut sets: Vec<String> = cols.iter().map(|(c, _)| format!("{c} = ?")).collect();
    sets.push("updated_at = ?".into());
    let mut values: Vec<Value> = cols.iter().map(|(_, v)| v.clone()).collect();
    values.push(text(&now()));
    values.push(text(id));
    let changed = conn
        .execute(
            &format!("UPDATE {table} SET {} WHERE id = ?", sets.join(", ")),
            rusqlite::params_from_iter(values),
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("{table} {id} not found"));
    }
    Ok(())
}
