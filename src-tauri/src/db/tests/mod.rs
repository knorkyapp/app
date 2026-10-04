//! The database's tests, one file per topic: opening and moving the file,
//! the resets, and the schema. The app's reads and writes are tested where
//! they live, in `src/storage/sql/`.

mod open;
mod reset;
mod schema;

use super::*;

use rusqlite::Connection;

// Helpers private to one topic file, `pub(super)` so these tests reach them.
use super::relocate::{after_open_refused, sidecar};
use super::schema::{ensure_client_lexware_columns, ensure_saved_view_mode_column};

fn mem() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    init(&conn).unwrap();
    conn
}
