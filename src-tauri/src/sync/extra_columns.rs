//! Values in `_extra` that belong in a column, moved there.
//!
//! A download puts every server column a build does not name into `_extra`
//! (`schema::put_statement`). When an older build has opened a file a newer
//! one migrated (`migrations::OlderBuilds::CanOpen`), the file has the column
//! but the older build does not know it: what it downloaded for that column
//! waits in `_extra`, newer than what the column holds. So when a build that
//! knows the column opens the file, it moves the value over here, before sync
//! connects, in one transaction, with the CRUD triggers lifted meanwhile —
//! these values came from the server and must not be queued to go back up.

use rusqlite::Connection;

use super::schema::{synced_column_defaults, SYNCED_TABLES};
use super::triggers;

/// The rows of `table` whose `_extra` holds a key named like one of
/// `columns`, as a WHERE clause.
fn holding(columns: &[String]) -> String {
    let keys = columns
        .iter()
        .map(|c| format!("json_type(_extra, '$.{c}') IS NOT NULL"))
        .collect::<Vec<_>>()
        .join(" OR ");
    format!("_extra IS NOT NULL AND json_valid(_extra) AND ({keys})")
}

fn columns(table: &str) -> Vec<String> {
    synced_column_defaults(table)
        .into_iter()
        .map(|(name, _)| name)
        .collect()
}

/// Moves every `_extra` value named like a column of its table into that
/// column, and returns how many rows had one.
pub fn adopt(conn: &Connection) -> Result<usize, String> {
    let mut found = 0;
    for table in SYNCED_TABLES {
        let n: i64 = conn
            .query_row(
                &format!(
                    "SELECT count(*) FROM {table} WHERE {}",
                    holding(&columns(table))
                ),
                [],
                |r| r.get(0),
            )
            .map_err(|e| format!("looking for column values in {table}._extra: {e}"))?;
        found += n as usize;
    }
    if found == 0 {
        return Ok(0);
    }
    conn.execute_batch("BEGIN IMMEDIATE")
        .map_err(|e| e.to_string())?;
    let result = move_values(conn);
    let end = if result.is_ok() { "COMMIT" } else { "ROLLBACK" };
    conn.execute_batch(end).map_err(|e| e.to_string())?;
    result.map(|()| found)
}

fn move_values(conn: &Connection) -> Result<(), String> {
    let had_triggers = triggers::installed(conn)?;
    if had_triggers {
        triggers::remove(conn)?;
    }
    for table in SYNCED_TABLES {
        for column in columns(table) {
            // One column at a time: a row may hold several, and each moves
            // only when its own key is there.
            conn.execute(
                &format!(
                    "UPDATE {table}
                        SET {column} = json_extract(_extra, '$.{column}'),
                            _extra = NULLIF(json_remove(_extra, '$.{column}'), '{{}}')
                      WHERE {}",
                    holding(std::slice::from_ref(&column)),
                ),
                [],
            )
            .map_err(|e| format!("moving {table}.{column} out of _extra: {e}"))?;
        }
    }
    if had_triggers {
        triggers::install(conn)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;

    use super::adopt;
    use crate::db;
    use crate::sync::triggers;
    use crate::test_rows as rows;

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    fn task(conn: &Connection, id: &str) -> (Option<i64>, Option<String>) {
        conn.query_row(
            "SELECT number, _extra FROM tasks WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    }

    #[tokio::test]
    async fn a_value_an_older_build_downloaded_moves_into_its_column() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("z.db");
        let id = {
            let opened = db::open(&path).await.unwrap();
            let conn = opened.db.writer().await.unwrap();
            let ws = rows::workspace(&conn);
            let project = rows::project(&conn, &ws, None);
            let id = rows::task(&conn, &project);
            // What an older build's download leaves: the column stale, the
            // server's value in `_extra`, beside a key no build knows.
            conn.execute(
                r#"UPDATE tasks SET number = 3, _extra = '{"number":9,"user_id":"u1"}' WHERE id = ?1"#,
                [&id],
            )
            .unwrap();
            id
        };

        let opened = db::open(&path).await.unwrap();
        let conn = opened.db.writer().await.unwrap();
        assert_eq!(
            task(&conn, &id),
            (Some(9), Some(r#"{"user_id":"u1"}"#.into()))
        );
    }

    #[tokio::test]
    async fn a_null_from_the_server_clears_the_column_and_nothing_is_queued() {
        let dir = tempfile::tempdir().unwrap();
        let opened = db::open(dir.path().join("z.db")).await.unwrap();
        let conn = opened.db.writer().await.unwrap();
        let ws = rows::workspace(&conn);
        let project = rows::project(&conn, &ws, None);
        let id = rows::task(&conn, &project);
        conn.execute(
            r#"UPDATE tasks SET number = 3, _extra = '{"number":null}' WHERE id = ?1"#,
            [&id],
        )
        .unwrap();
        triggers::install(&conn).unwrap();
        conn.execute("DELETE FROM ps_crud", []).unwrap();

        assert_eq!(adopt(&conn).unwrap(), 1);

        assert_eq!(task(&conn, &id), (None, None));
        assert_eq!(count(&conn, "SELECT count(*) FROM ps_crud"), 0);
        assert!(triggers::installed(&conn).unwrap(), "the triggers are back");
        assert_eq!(adopt(&conn).unwrap(), 0, "nothing is left to move");
    }
}
