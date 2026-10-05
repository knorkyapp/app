//! What migration 1 does beyond its SQL (`src-tauri/migrations/0001_initial.sql`).

use rusqlite::Connection;

/// Records the schema edition this file was built from: `BASELINE_REVISION`,
/// the edition frozen into `0001_initial.sql`. Before the freeze, `schema.sql`
/// was applied as it stood and every change bumped the edition; a file built
/// from an older one is still refused at start (`migrations::migrate`), since
/// no migration can bring it up to date.
pub fn stamp_baseline(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS baseline_revision (revision INTEGER NOT NULL);
         DELETE FROM baseline_revision;",
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO baseline_revision (revision) VALUES (?1)",
        [crate::migrations::BASELINE_REVISION],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
