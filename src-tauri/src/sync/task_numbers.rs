//! Task numbers are the server's, per account (`#12` in a project). A number
//! kept on a device that left the account, or that is about to upload its
//! rows to one (which numbers them anew), could later change; a task without
//! one shows none.

use rusqlite::Connection;

/// Forgets every task's number. Run it while no sync triggers are installed,
/// so the clear is not queued for upload.
pub fn forget(c: &Connection) -> Result<(), String> {
    c.execute(
        "UPDATE tasks SET number = NULL WHERE number IS NOT NULL",
        [],
    )
    .map(|_| ())
    .map_err(|e| format!("forgetting task numbers: {e}"))
}
