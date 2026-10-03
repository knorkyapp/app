//! Time entries and the running timer.

use rusqlite::{Connection, Row};

use super::set_clause::SetClause;
use super::tasks::task_exists;
use super::{new_id, now_iso};
use crate::models::{DateRange, EntryPatch, NewEntry, TimeEntry};

fn map_time_entry(row: &Row) -> rusqlite::Result<TimeEntry> {
    Ok(TimeEntry {
        id: row.get("id")?,
        task_id: row.get("task_id")?,
        note: row.get("note")?,
        start_time: row.get("start_time")?,
        end_time: row.get("end_time")?,
        duration_ms: row.get("duration_ms")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
        owner_device_id: row.get("owner_device_id")?,
        heartbeat_at: row.get("heartbeat_at")?,
    })
}

/// Parse an ISO-8601 timestamp to epoch milliseconds.
fn parse_ms(iso: &str) -> Result<i64, String> {
    chrono::DateTime::parse_from_rfc3339(iso)
        .map(|dt| dt.timestamp_millis())
        .map_err(|e| e.to_string())
}

pub(super) fn get_entry(conn: &Connection, id: &str) -> Result<TimeEntry, String> {
    conn.query_row(
        "SELECT * FROM time_entries WHERE id = ?1",
        [id],
        map_time_entry,
    )
    .map_err(|_| format!("entry {id} not found"))
}

/// Create a manual, already-finished entry. Unlike start_timer this does NOT
/// stop a running timer — it just inserts a closed entry (for manual time edits).
pub fn create_entry(conn: &Connection, input: NewEntry) -> Result<TimeEntry, String> {
    if !task_exists(conn, &input.task_id)? {
        return Err(format!("task {} not found", input.task_id));
    }
    let id = new_id();
    let now = now_iso();
    let duration_ms = (parse_ms(&input.end_time)? - parse_ms(&input.start_time)?).max(0);
    conn.execute(
        "INSERT INTO time_entries (id, task_id, note, start_time, end_time, duration_ms, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, NULL)",
        rusqlite::params![id, input.task_id, input.note, input.start_time, input.end_time, duration_ms, now],
    )
    .map_err(|e| e.to_string())?;
    get_entry(conn, &id)
}

pub fn start_timer(
    conn: &Connection,
    task_id: &str,
    note: &str,
    device_id: &str,
) -> Result<TimeEntry, String> {
    if !task_exists(conn, task_id)? {
        return Err(format!("task {task_id} not found"));
    }
    let now = now_iso();
    let id = new_id();
    conn.execute(
        "INSERT INTO time_entries
         (id, task_id, note, start_time, end_time, duration_ms, created_at, updated_at, deleted_at, owner_device_id, heartbeat_at)
         VALUES (?1, ?2, ?3, ?4, NULL, 0, ?4, ?4, NULL, ?5, ?4)",
        rusqlite::params![id, task_id, note, now, device_id],
    )
    .map_err(|e| e.to_string())?;
    get_entry(conn, &id)
}

/// Close a running entry at `duration_ms`.
///
/// `_device_id` is unread on purpose: any device may stop any timer, and this is
/// the one deliberate cross-device write in the design — a user pressing Stop
/// means it. It is in the signature so the boundary carries the caller's identity
/// the way every other timer call does, and so adding an ownership rule later is
/// a change to this function and not to five call sites.
pub fn stop_timer(
    conn: &Connection,
    id: &str,
    duration_ms: i64,
    _device_id: &str,
) -> Result<TimeEntry, String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE time_entries SET end_time=?2, duration_ms=?3, updated_at=?2, \
             owner_device_id = NULL, heartbeat_at = NULL WHERE id=?1",
            rusqlite::params![id, now, duration_ms],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("entry {id} not found"));
    }
    get_entry(conn, id)
}

/// Bank a running entry's credited duration.
///
/// Only the owning device may do this for a *running* entry: every device shows
/// the entry counting up, but two devices writing this column from their own
/// clocks credit more time than elapsed once parallel tracking divides it. A
/// finished entry has no owner and may be corrected by anyone — editing history
/// is not banking.
///
/// A NULL owner on a running entry is refused too, not just a conflicting one.
/// This command is reachable from any renderer code, and a permitted write here
/// also refreshes `heartbeat_at` — which would make an unclaimed (or genuinely
/// abandoned) entry look alive and block the very claim (`claim_running_entry`)
/// that exists to rescue it. Claim it first.
pub fn set_entry_duration(
    conn: &Connection,
    id: &str,
    duration_ms: i64,
    device_id: &str,
) -> Result<TimeEntry, String> {
    let existing = get_entry(conn, id)?;
    let is_running = existing.end_time.is_none();
    if is_running {
        match existing.owner_device_id.as_deref() {
            Some(owner) if owner == device_id => {}
            Some(owner) => {
                return Err(format!(
                    "entry {id} is running on another device (owner {owner}); \
                     only its owner banks its duration"
                ));
            }
            None => {
                return Err(format!(
                    "entry {id} is running and unclaimed; claim it before banking its duration"
                ));
            }
        }
    }
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE time_entries SET duration_ms=?2, updated_at=?3, \
             heartbeat_at = CASE WHEN end_time IS NULL THEN ?3 ELSE heartbeat_at END \
             WHERE id=?1",
            rusqlite::params![id, duration_ms, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("entry {id} not found"));
    }
    get_entry(conn, id)
}

/// How long an owner may be silent before another device may take its running
/// entries over. The heartbeat is 15s, so this is eight missed beats — long
/// enough that a busy machine or a slow sync is not mistaken for a closed lid.
const OWNER_SILENCE_MS: i64 = 120_000;

/// Take over banking an entry whose owner has gone quiet — a closed laptop lid,
/// a killed process. Refuses while the owner is still beating, so two devices
/// cannot trade ownership back and forth every beat.
pub fn claim_running_entry(
    conn: &Connection,
    id: &str,
    device_id: &str,
) -> Result<TimeEntry, String> {
    let existing = get_entry(conn, id)?;
    if existing.end_time.is_some() {
        return Err(format!("entry {id} is not running"));
    }
    if existing.owner_device_id.as_deref() == Some(device_id) {
        return Ok(existing);
    }
    let silent_for = match existing.heartbeat_at.as_deref() {
        // No heartbeat at all: nothing has ever banked it, so it is free.
        None => OWNER_SILENCE_MS + 1,
        Some(beat) => parse_ms(&now_iso())? - parse_ms(beat)?,
    };
    if silent_for < OWNER_SILENCE_MS {
        return Err(format!(
            "entry {id} is still being tracked on another device"
        ));
    }
    let now = now_iso();
    conn.execute(
        "UPDATE time_entries SET owner_device_id=?2, heartbeat_at=?3, updated_at=?3 WHERE id=?1",
        rusqlite::params![id, device_id, now],
    )
    .map_err(|e| e.to_string())?;
    get_entry(conn, id)
}

pub fn get_running_entries(conn: &Connection) -> Result<Vec<TimeEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT * FROM time_entries WHERE end_time IS NULL AND deleted_at IS NULL ORDER BY start_time",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], map_time_entry)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn list_entries(conn: &Connection, filter: DateRange) -> Result<Vec<TimeEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT * FROM time_entries
             WHERE deleted_at IS NULL AND start_time >= ?1 AND start_time < ?2
             ORDER BY start_time",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![filter.from, filter.to], map_time_entry)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

pub fn list_entries_by_task(conn: &Connection, task_id: &str) -> Result<Vec<TimeEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT * FROM time_entries
             WHERE deleted_at IS NULL AND task_id = ?1
             ORDER BY start_time DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([task_id], map_time_entry)
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())
}

/// Save the fields the dialog actually edited. `baseline` is the patch as the
/// dialog was opened with; anything equal in both is left alone, so a note or a
/// task reassignment another device made survives an edit to the times.
pub fn update_entry(
    conn: &Connection,
    id: &str,
    patch: EntryPatch,
    baseline: EntryPatch,
) -> Result<TimeEntry, String> {
    let existing = get_entry(conn, id)?;
    if let Some(ref tid) = patch.task_id {
        if !task_exists(conn, tid)? {
            return Err(format!("task {tid} not found"));
        }
    }
    let now = now_iso();
    // `duration_ms` is derived from the two timestamps rather than submitted, so
    // it is compared against what the baseline's timestamps imply — otherwise an
    // untouched entry would still rewrite the column with the same number, and a
    // save that changed nothing would produce a sync upload.
    let duration_of = |p: &EntryPatch| -> Result<i64, String> {
        Ok(match p.end_time {
            Some(ref end) => (parse_ms(end)? - parse_ms(&p.start_time)?).max(0),
            None => 0,
        })
    };
    let task_id = patch
        .task_id
        .clone()
        .unwrap_or_else(|| existing.task_id.clone());
    let baseline_task_id = baseline
        .task_id
        .clone()
        .unwrap_or_else(|| existing.task_id.clone());

    let mut set = SetClause::new();
    set.set("task_id", task_id, baseline_task_id);
    set.set("note", patch.note.clone(), baseline.note.clone());
    set.set(
        "start_time",
        patch.start_time.clone(),
        baseline.start_time.clone(),
    );
    set.set(
        "end_time",
        patch.end_time.clone(),
        baseline.end_time.clone(),
    );
    set.set("duration_ms", duration_of(&patch)?, duration_of(&baseline)?);

    if !set.is_empty() {
        let changed = set.apply(conn, "time_entries", id, &now)?;
        if changed == 0 {
            return Err(format!("entry {id} not found"));
        }
    }
    get_entry(conn, id)
}

pub fn delete_entry(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE time_entries SET deleted_at=?2, updated_at=?2 WHERE id=?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("entry {id} not found"));
    }
    Ok(())
}
