//! Rows PowerSync parked in `ps_untyped`, moved into the app's tables.
//!
//! A build that does not know a synced table yet (`SYNCED_TABLES` lacks it)
//! still downloads its rows: PowerSync keeps them in `ps_untyped`, and moves
//! them out only for its own view tables, never for raw tables. The rows are
//! not downloaded again either. So when a build that knows the table opens
//! the file, it takes them over here, before sync connects: parents first,
//! in one transaction, with the CRUD triggers lifted meanwhile — these rows
//! came from the server and must not be queued to go back up.

use rusqlite::Connection;

use super::schema::{synced_column_defaults, SYNCED_TABLES};
use super::triggers;

/// Moves every parked row of a known synced table into that table, and
/// returns how many there were. A column the row lacks takes schema.sql's
/// default; a key the table does not have lands in `_extra`, as a download
/// would put it. A row already in the table keeps what is there.
pub fn adopt(conn: &Connection) -> Result<usize, String> {
    let parked: i64 = conn
        .query_row(
            &format!(
                "SELECT count(*) FROM ps_untyped WHERE type IN ({})",
                vec!["?"; SYNCED_TABLES.len()].join(", ")
            ),
            rusqlite::params_from_iter(SYNCED_TABLES),
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if parked == 0 {
        return Ok(0);
    }
    conn.execute_batch("BEGIN IMMEDIATE")
        .map_err(|e| e.to_string())?;
    let result = move_rows(conn);
    let end = if result.is_ok() { "COMMIT" } else { "ROLLBACK" };
    conn.execute_batch(end).map_err(|e| e.to_string())?;
    result.map(|()| parked as usize)
}

fn move_rows(conn: &Connection) -> Result<(), String> {
    let had_triggers = triggers::installed(conn)?;
    if had_triggers {
        triggers::remove(conn)?;
    }
    for table in SYNCED_TABLES {
        let columns = synced_column_defaults(table);
        let names = columns.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>();
        let values = columns
            .iter()
            .map(|(name, default)| {
                let read = format!("json_extract(data, '$.{name}')");
                match default {
                    Some(d) => format!("COALESCE({read}, {d})"),
                    None => read,
                }
            })
            .collect::<Vec<_>>();
        let known = names
            .iter()
            .map(|n| format!("'$.{n}'"))
            .collect::<Vec<_>>()
            .join(", ");
        conn.execute(
            &format!(
                "INSERT INTO {table} (id, {}, _extra)
                 SELECT id, {}, NULLIF(json_remove(data, {known}), '{{}}')
                 FROM ps_untyped WHERE type = ?1
                 ON CONFLICT(id) DO NOTHING",
                names.join(", "),
                values.join(", "),
            ),
            [table],
        )
        .map_err(|e| format!("moving the parked {table} rows: {e}"))?;
        conn.execute("DELETE FROM ps_untyped WHERE type = ?1", [table])
            .map_err(|e| e.to_string())?;
    }
    if had_triggers {
        triggers::install(conn)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;
    use serde_json::json;

    use super::adopt;
    use crate::db::{self, Opened};
    use crate::sync::triggers;
    use crate::test_rows as rows;

    async fn open_db(dir: &tempfile::TempDir) -> Opened {
        db::open(dir.path().join("z.db")).await.unwrap()
    }

    fn park(conn: &Connection, table: &str, id: &str, data: serde_json::Value) {
        conn.execute(
            "INSERT INTO ps_untyped (type, id, data) VALUES (?1, ?2, ?3)",
            rusqlite::params![table, id, data.to_string()],
        )
        .unwrap();
    }

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    /// What a build without the task field tables leaves behind.
    fn park_a_field_and_its_value(conn: &Connection) -> (String, String) {
        let ws = rows::workspace(conn);
        let project = rows::project(conn, &ws, None);
        let task = rows::task(conn, &project);
        let at = "2026-10-28T12:00:00.000Z";
        // the value first: the order in ps_untyped is not the tables' order
        park(
            conn,
            "task_field_values",
            &format!("{task}:f1"),
            json!({ "task_id": task, "field_id": "f1", "value": "\"ABC-1\"",
                    "created_at": at, "updated_at": at, "deleted_at": null,
                    "user_id": "u1" }),
        );
        park(
            conn,
            "task_fields",
            "f1",
            json!({ "workspace_id": ws, "label": "Ticket", "type": "text",
                    "created_at": at, "updated_at": at, "deleted_at": null }),
        );
        (task, ws)
    }

    #[tokio::test]
    async fn a_reopened_file_takes_over_the_rows_an_older_build_parked() {
        let dir = tempfile::tempdir().unwrap();
        let task = {
            let opened = open_db(&dir).await;
            let conn = opened.db.writer().await.unwrap();
            park_a_field_and_its_value(&conn).0
        };

        let opened = open_db(&dir).await;
        let conn = opened.db.writer().await.unwrap();
        assert_eq!(count(&conn, "SELECT count(*) FROM ps_untyped"), 0);
        let (label, config, sort): (String, String, i64) = conn
            .query_row(
                "SELECT label, config, sort_order FROM task_fields WHERE id = 'f1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!((label.as_str(), config.as_str(), sort), ("Ticket", "{}", 0));
        let (value, extra): (String, Option<String>) = conn
            .query_row(
                "SELECT value, _extra FROM task_field_values WHERE task_id = ?1",
                [&task],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(value, "\"ABC-1\"");
        assert_eq!(extra.as_deref(), Some(r#"{"user_id":"u1"}"#));
    }

    #[tokio::test]
    async fn the_rows_taken_over_are_not_queued_for_upload() {
        let dir = tempfile::tempdir().unwrap();
        let opened = open_db(&dir).await;
        let conn = opened.db.writer().await.unwrap();
        park_a_field_and_its_value(&conn);
        triggers::install(&conn).unwrap();
        conn.execute("DELETE FROM ps_crud", []).unwrap();

        assert_eq!(adopt(&conn).unwrap(), 2);

        assert_eq!(count(&conn, "SELECT count(*) FROM ps_crud"), 0);
        assert_eq!(count(&conn, "SELECT count(*) FROM task_field_values"), 1);
        assert!(triggers::installed(&conn).unwrap(), "the triggers are back");
    }

    /// A build before protocol 15 parks the dashboard's widgets; this one
    /// takes them over, spec and layout as the JSON text they arrived as.
    #[tokio::test]
    async fn parked_dashboard_widgets_are_taken_over() {
        let dir = tempfile::tempdir().unwrap();
        let opened = open_db(&dir).await;
        let conn = opened.db.writer().await.unwrap();
        let at = "2026-11-22T10:00:00.000Z";
        park(
            &conn,
            "dashboard_widgets",
            "dw1",
            json!({ "title": "Hours", "spec": "{\"root\":\"a\"}",
                    "layout": "{\"x\":0,\"y\":0,\"w\":4,\"h\":2}", "catalog_version": 2,
                    "created_at": at, "updated_at": at, "deleted_at": null,
                    "user_id": "u1" }),
        );

        assert_eq!(adopt(&conn).unwrap(), 1);

        let row: (String, String, String, i64, Option<String>) = conn
            .query_row(
                "SELECT title, spec, layout, catalog_version, _extra
                 FROM dashboard_widgets WHERE id = 'dw1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap();
        assert_eq!(
            row,
            (
                "Hours".into(),
                "{\"root\":\"a\"}".into(),
                "{\"x\":0,\"y\":0,\"w\":4,\"h\":2}".into(),
                2,
                Some(r#"{"user_id":"u1"}"#.into())
            )
        );
    }

    /// A build before notes existed parks them; this one takes them over, an
    /// encrypted note's envelope as the JSON text it arrived as.
    #[tokio::test]
    async fn parked_notes_are_taken_over() {
        let dir = tempfile::tempdir().unwrap();
        let opened = open_db(&dir).await;
        let conn = opened.db.writer().await.unwrap();
        let ws = rows::workspace(&conn);
        let at = "2026-12-17T10:00:00.000Z";
        park(
            &conn,
            "notes",
            "n1",
            json!({ "workspace_id": ws, "client_id": null, "project_id": null,
                    "type": "encrypted", "title": "Call", "body": "{\"v\":1}",
                    "body_rev": "r2", "body_base": "r1", "note_date": "2026-12-17",
                    "conflict_of": null, "created_at": at, "updated_at": at,
                    "deleted_at": null, "user_id": "u1" }),
        );

        assert_eq!(adopt(&conn).unwrap(), 1);

        let row: (
            String,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
        ) = conn
            .query_row(
                "SELECT type, title, body, body_rev, body_base, _extra
                 FROM notes WHERE id = 'n1'",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(
            row,
            (
                "encrypted".into(),
                "Call".into(),
                "{\"v\":1}".into(),
                "r2".into(),
                Some("r1".into()),
                Some(r#"{"user_id":"u1"}"#.into())
            )
        );
    }

    #[tokio::test]
    async fn nothing_parked_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let opened = open_db(&dir).await;
        let conn = opened.db.writer().await.unwrap();
        assert_eq!(adopt(&conn).unwrap(), 0);
    }
}
