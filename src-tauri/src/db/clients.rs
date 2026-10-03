//! Clients and their goal lists.

use rusqlite::{Connection, Row};

use super::set_clause::SetClause;
use super::{new_id, now_iso, with_savepoint};
use crate::models::{Client, ClientGoal, NewClient, NewClientGoal};

fn map_client(row: &Row) -> rusqlite::Result<Client> {
    Ok(Client {
        id: row.get("id")?,
        workspace_id: row.get("workspace_id")?,
        name: row.get("name")?,
        color: row.get("color")?,
        icon: row.get("icon")?,
        hourly_rate_cents: row.get("hourly_rate_cents")?,
        currency: row.get("currency")?,
        lexware_contact_id: row.get("lexware_contact_id")?,
        tax_type: row.get("tax_type")?,
        tax_rate_percentage: row.get("tax_rate_percentage")?,
        goals: Vec::new(),
        archived: row.get::<_, i64>("archived")? != 0,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        deleted_at: row.get("deleted_at")?,
    })
}

/// A client's goals, ascending by minutes — the order every caller expects.
/// `deleted_at IS NULL` because a removed goal is soft-deleted, so sync can
/// express the removal; it must still be invisible to everything above.
fn load_goals(conn: &Connection, client_id: &str) -> Result<Vec<ClientGoal>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, client_id, label, minutes FROM client_goals \
             WHERE client_id = ?1 AND deleted_at IS NULL ORDER BY minutes ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([client_id], |row| {
            Ok(ClientGoal {
                id: row.get(0)?,
                client_id: row.get(1)?,
                label: row.get(2)?,
                minutes: row.get(3)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// The id a submitted goal actually claims, or `None` for a brand-new row.
///
/// An empty id means "brand new", not "the row whose id is the empty string":
/// `ClientGoal.id` is a `String` with a serde default, so the form sends "" for a
/// row the user just added. Normalising here as well as in `update_client` is
/// belt and braces — two new goals in one save would otherwise both insert id ""
/// and collide on `client_goals.id`, rejecting the whole save.
fn submitted_id(g: &NewClientGoal) -> Option<&str> {
    g.id.as_deref().filter(|s| !s.is_empty())
}

/// Apply the submitted goal list to what is stored: update the goals that came
/// back with an id, insert the ones that did not, and soft-delete the ones the
/// user removed. Goals keep their ids across saves: deleting and reinserting
/// them with fresh ids is harmless on one device, but makes two syncing devices
/// double a client's goals on every save.
///
/// A savepoint, not a transaction: the callers (`create_client`,
/// `update_client`) may already be inside one, and SQLite rejects a nested BEGIN.
fn replace_goals(
    conn: &Connection,
    client_id: &str,
    goals: &[NewClientGoal],
    now: &str,
) -> Result<(), String> {
    with_savepoint(conn, "replace_goals", || {
        let keep: Vec<&str> = goals.iter().filter_map(submitted_id).collect();
        let mut stmt = conn
            .prepare("SELECT id FROM client_goals WHERE client_id = ?1 AND deleted_at IS NULL")
            .map_err(|e| e.to_string())?;
        let existing: Vec<String> = stmt
            .query_map([client_id], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        drop(stmt);
        // Soft delete, like every other entity, and for the same reason as
        // tags: a row that is simply gone is the one change "deleting
        // wins" cannot express, so a hard-deleted goal reappears from the other
        // device — and goals feed invoices. Marked first, so a goal removed in
        // the same save cannot collide with a new one put in its place.
        for id in existing.iter().filter(|id| !keep.contains(&id.as_str())) {
            conn.execute(
                "UPDATE client_goals SET deleted_at=?2, updated_at=?2 WHERE id=?1",
                rusqlite::params![id, now],
            )
            .map_err(|e| e.to_string())?;
        }
        for g in goals {
            match submitted_id(g) {
                Some(id) if existing.iter().any(|e| e == id) => {
                    conn.execute(
                        "UPDATE client_goals SET label=?2, minutes=?3, updated_at=?4 WHERE id=?1",
                        rusqlite::params![id, g.label, g.minutes, now],
                    )
                    .map_err(|e| e.to_string())?;
                }
                // An id we have never seen is treated as new rather than
                // refused: a goal that arrived by sync and was then edited
                // offline must not be lost to a failed lookup.
                //
                // `ON CONFLICT` because the insert can still collide: `existing`
                // holds only this client's live goals, so an id the database keeps
                // as a tombstone — or one belonging to another client — would
                // otherwise fail the whole client save with a raw "UNIQUE
                // constraint failed" in front of the user. The two conditions
                // on the conflict clause are the load-bearing part.
                // `deleted_at IS NULL` keeps the "deleting wins" conflict rule
                // true by refusing to revive a removed goal, and `client_id`
                // keeps one client's save from overwriting another client's
                // goal. Either way the collision leaves the stored row alone
                // instead of refusing the save.
                _ => {
                    let id = submitted_id(g).map(str::to_string).unwrap_or_else(new_id);
                    conn.execute(
                        "INSERT INTO client_goals (id, client_id, label, minutes, created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?5, NULL)
                         ON CONFLICT(id) DO UPDATE SET
                           label      = excluded.label,
                           minutes    = excluded.minutes,
                           updated_at = excluded.updated_at
                         WHERE client_goals.deleted_at IS NULL
                           AND client_goals.client_id = excluded.client_id",
                        rusqlite::params![id, client_id, g.label, g.minutes, now],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }
        Ok(())
    })
}

/// The same question for a goal list. Sorted by the identity `ClientGoal`'s
/// `PartialEq` uses — `id`, then `minutes`, then `label`, never `client_id` (see
/// models.rs) — so the comparison stays order-insensitive without `Ord` on
/// `ClientGoal` itself. Sorting by `id` first also settles the case `load_goals`
/// cannot: its `ORDER BY minutes ASC` leaves two goals at the same threshold in
/// whatever order SQLite chose.
fn same_goal_set(a: &[ClientGoal], b: &[ClientGoal]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let key = |g: &ClientGoal| (g.id.clone(), g.minutes, g.label.clone());
    let mut a: Vec<_> = a.iter().map(key).collect();
    let mut b: Vec<_> = b.iter().map(key).collect();
    a.sort();
    b.sort();
    a == b
}

pub fn list_clients(conn: &Connection) -> Result<Vec<Client>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM clients WHERE deleted_at IS NULL AND archived = 0 ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_client).map_err(|e| e.to_string())?;
    let mut clients = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    for client in clients.iter_mut() {
        client.goals = load_goals(conn, &client.id)?;
    }
    Ok(clients)
}

pub fn list_all_clients(conn: &Connection) -> Result<Vec<Client>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM clients WHERE deleted_at IS NULL ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_client).map_err(|e| e.to_string())?;
    let mut clients = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    for client in clients.iter_mut() {
        client.goals = load_goals(conn, &client.id)?;
    }
    Ok(clients)
}

pub(super) fn get_client(conn: &Connection, id: &str) -> Result<Client, String> {
    let mut client = conn
        .query_row("SELECT * FROM clients WHERE id = ?1", [id], map_client)
        .map_err(|_| format!("client {id} not found"))?;
    client.goals = load_goals(conn, &client.id)?;
    Ok(client)
}

pub fn create_client(conn: &Connection, input: NewClient) -> Result<Client, String> {
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO clients (id, workspace_id, name, color, icon, hourly_rate_cents, currency, lexware_contact_id, tax_type, tax_rate_percentage, archived, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?11, NULL)",
        rusqlite::params![id, input.workspace_id, input.name, input.color, input.icon, input.hourly_rate_cents, input.currency, input.lexware_contact_id, input.tax_type, input.tax_rate_percentage, now],
    )
    .map_err(|e| e.to_string())?;
    replace_goals(conn, &id, &input.goals, &now)?;
    get_client(conn, &id)
}

/// Save the fields the caller actually edited. `baseline` is the client as the
/// caller loaded it; anything equal in both is left alone, so a name another
/// device changed in the meantime survives an edit to the colour.
///
/// `workspace_id` is deliberately not one of the columns this writes: doing so
/// would let a save move a client to a different workspace, a capability
/// nobody asked for.
pub fn update_client(conn: &Connection, c: Client, baseline: Client) -> Result<Client, String> {
    let now = now_iso();
    with_savepoint(conn, "update_client", || {
        let mut set = SetClause::new();
        set.set("name", c.name.clone(), baseline.name.clone());
        set.set("color", c.color.clone(), baseline.color.clone());
        set.set("icon", c.icon.clone(), baseline.icon.clone());
        set.set(
            "hourly_rate_cents",
            c.hourly_rate_cents,
            baseline.hourly_rate_cents,
        );
        set.set("currency", c.currency.clone(), baseline.currency.clone());
        set.set(
            "lexware_contact_id",
            c.lexware_contact_id.clone(),
            baseline.lexware_contact_id.clone(),
        );
        set.set("tax_type", c.tax_type.clone(), baseline.tax_type.clone());
        set.set(
            "tax_rate_percentage",
            c.tax_rate_percentage,
            baseline.tax_rate_percentage,
        );
        set.set("archived", c.archived as i64, baseline.archived as i64);

        // Skipped wholesale when the caller did not touch the list, so a name
        // edit does not rewrite every goal row and hand sync a change it then
        // has to merge. `ClientGoal`'s `PartialEq` ignores `client_id` (see
        // models.rs) — the wire format the frontend submits never carries one.
        let goals_changed = !same_goal_set(&c.goals, &baseline.goals);

        if !set.is_empty() {
            let changed = set.apply(conn, "clients", &c.id, &now)?;
            if changed == 0 {
                return Err(format!("client {} not found", c.id));
            }
        } else if goals_changed {
            // No scalar column changed, but the goal list did. `client_goals`
            // rows carry their own timestamps, but the client's own clock is
            // what the reporting layer reads, so a goals-only edit must still
            // bump it — mirrors the tags-changed branch of `update_task`.
            let changed = conn
                .execute(
                    "UPDATE clients SET updated_at=?1 WHERE id=?2",
                    rusqlite::params![now, c.id],
                )
                .map_err(|e| e.to_string())?;
            if changed == 0 {
                return Err(format!("client {} not found", c.id));
            }
        }
        // No existence check for a save that changes nothing, unlike
        // `update_task`'s `task_exists`: a row missing outright is reported by
        // the `get_client` this function ends with. A tombstoned client is not
        // refused, because `get_client` does not filter `deleted_at`; refusing
        // it here and for the other entities belongs in `SetClause::apply`.

        if goals_changed {
            let incoming: Vec<NewClientGoal> = c
                .goals
                .iter()
                .map(|g| NewClientGoal {
                    // An empty id is how the form says "brand new": `ClientGoal.id`
                    // is a String with a serde default, so a new row arrives as ""
                    // and not as an absent field. Passing "" through as an id would
                    // make two goals added in one save collide on `client_goals.id`.
                    id: Some(g.id.clone()).filter(|s| !s.is_empty()),
                    label: g.label.clone(),
                    minutes: g.minutes,
                })
                .collect();
            replace_goals(conn, &c.id, &incoming, &now)?;
        }
        Ok(())
    })?;
    get_client(conn, &c.id)
}

pub fn archive_client(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    let changed = conn
        .execute(
            "UPDATE clients SET archived=1, updated_at=?2 WHERE id=?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("client {id} not found"));
    }
    Ok(())
}

/// Permanently remove a client by soft-deleting it and all its projects, tasks and entries.
pub fn delete_client(conn: &Connection, id: &str) -> Result<(), String> {
    let now = now_iso();
    conn.execute(
        "UPDATE time_entries SET deleted_at=?2, updated_at=?2
         WHERE deleted_at IS NULL AND task_id IN (
           SELECT t.id FROM tasks t JOIN projects p ON t.project_id = p.id WHERE p.client_id = ?1
         )",
        rusqlite::params![id, now],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE tasks SET deleted_at=?2, updated_at=?2
         WHERE deleted_at IS NULL AND project_id IN (SELECT id FROM projects WHERE client_id = ?1)",
        rusqlite::params![id, now],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE projects SET deleted_at=?2, updated_at=?2 WHERE deleted_at IS NULL AND client_id = ?1",
        rusqlite::params![id, now],
    )
    .map_err(|e| e.to_string())?;
    let changed = conn
        .execute(
            "UPDATE clients SET deleted_at=?2, updated_at=?2 WHERE deleted_at IS NULL AND id = ?1",
            rusqlite::params![id, now],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("client {id} not found"));
    }
    Ok(())
}
