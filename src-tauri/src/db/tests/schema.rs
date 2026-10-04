//! Migration 1, the additive repairs, and the schema's deferred foreign keys.

use super::*;

use crate::test_rows::{self as rows, text};

/// Live goal minutes of every client, ascending.
fn goal_minutes(c: &Connection) -> Vec<i64> {
    let mut stmt = c
        .prepare("SELECT minutes FROM client_goals WHERE deleted_at IS NULL ORDER BY minutes")
        .unwrap();
    let minutes = stmt.query_map([], |r| r.get(0)).unwrap();
    minutes.map(|m| m.unwrap()).collect()
}

/// Live goal labels, in the same order as `goal_minutes`.
fn goal_labels(c: &Connection) -> Vec<String> {
    let mut stmt = c
        .prepare("SELECT label FROM client_goals WHERE deleted_at IS NULL ORDER BY minutes")
        .unwrap();
    let labels = stmt.query_map([], |r| r.get(0)).unwrap();
    labels.map(|l| l.unwrap()).collect()
}

fn count(c: &Connection, table: &str) -> i64 {
    c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

// ---- deferred foreign keys and the `_extra` / sync_rejections schema ----

#[test]
fn a_child_may_arrive_before_its_parent_inside_one_transaction() {
    // Sync applies rows in an order it does not control.
    let conn = mem();
    conn.execute_batch(
        "BEGIN;
         INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at)
           VALUES ('c1', 'w1', 'C', '#000', 't', 't');
         INSERT INTO workspaces (id, name, color, created_at, updated_at)
           VALUES ('w1', 'W', '#000', 't', 't');
         COMMIT;",
    )
    .unwrap();
}

#[test]
fn an_orphan_still_fails_at_commit() {
    let conn = mem();
    let err = conn
        .execute_batch(
            "BEGIN;
         INSERT INTO clients (id, workspace_id, name, color, created_at, updated_at)
           VALUES ('c1', 'nope', 'C', '#000', 't', 't');
         COMMIT;",
        )
        .unwrap_err();
    assert!(err.to_string().contains("FOREIGN KEY"), "{err}");
    conn.execute_batch("ROLLBACK").ok();
}

#[test]
fn every_synced_table_has_an_extra_column_and_the_log_does_not() {
    let conn = mem();
    for t in crate::sync::schema::SYNCED_TABLES {
        let has: bool = conn
            .query_row(
                "SELECT count(*) FROM pragma_table_info(?1) WHERE name = '_extra'",
                [t],
                |r| r.get::<_, i64>(0),
            )
            .unwrap()
            == 1;
        assert!(has, "{t} has no _extra");
    }
    let log: i64 = conn
        .query_row(
            "SELECT count(*) FROM pragma_table_info('sync_rejections') WHERE name = '_extra'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(log, 0);
}

#[test]
fn legacy_client_table_gains_the_lexware_columns() {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch(
        "CREATE TABLE clients (
           id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL,
           color TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
           hourly_rate_cents INTEGER, currency TEXT NOT NULL DEFAULT 'EUR',
           archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
           updated_at TEXT NOT NULL, deleted_at TEXT)",
    )
    .unwrap();

    ensure_client_lexware_columns(&c).unwrap();

    let names: Vec<String> = c
        .prepare("PRAGMA table_info(clients)")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert!(names.iter().any(|n| n == "lexware_contact_id"));
    assert!(names.iter().any(|n| n == "tax_type"));
    assert!(names.iter().any(|n| n == "tax_rate_percentage"));

    // running twice must not fail — startup calls it on every open
    ensure_client_lexware_columns(&c).unwrap();
}

#[test]
fn init_adds_parent_id_to_a_pre_grouping_database() {
    let c = Connection::open_in_memory().unwrap();
    // simulate drift: a tasks table from before grouping existed
    c.execute_batch(
        "PRAGMA foreign_keys = OFF;
         CREATE TABLE tasks (
           id TEXT PRIMARY KEY,
           project_id TEXT NOT NULL,
           title TEXT NOT NULL,
           estimate_minutes INTEGER,
           billable INTEGER NOT NULL DEFAULT 1,
           done INTEGER NOT NULL DEFAULT 0,
           notes TEXT NOT NULL DEFAULT '',
           sort_order INTEGER NOT NULL DEFAULT 0,
           hourly_rate_cents INTEGER,
           created_at TEXT NOT NULL,
           updated_at TEXT NOT NULL,
           deleted_at TEXT
         );",
    )
    .unwrap();

    init(&c).unwrap(); // must repair the old shape, not fail on it

    let cols: Vec<String> = c
        .prepare("PRAGMA table_info(tasks)")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert!(cols.iter().any(|name| name == "parent_id"));
}

#[test]
fn backfill_converts_legacy_goal_columns_into_rows_once() {
    let c = mem();
    let ws = rows::workspace(&c);
    let created = rows::client(&c, &ws);
    // simulate a database written before goals became a list
    c.execute(
        "UPDATE clients SET goal_min_minutes = 3600, goal_desired_minutes = 4800 WHERE id = ?1",
        [&created],
    )
    .unwrap();

    backfill_legacy_goals(&c).unwrap();

    assert_eq!(goal_minutes(&c), vec![3600, 4800]);
    assert_eq!(goal_labels(&c)[0], "");

    // the source columns are cleared, so a second run is a no-op
    backfill_legacy_goals(&c).unwrap();
    assert_eq!(goal_minutes(&c).len(), 2);
}

#[test]
fn backfill_leaves_a_client_that_already_has_goals_alone() {
    let c = mem();
    let ws = rows::workspace(&c);
    let created = rows::client(&c, &ws);
    rows::insert(
        &c,
        "client_goals",
        &[
            ("client_id", text(&created)),
            ("label", text("mine")),
            ("minutes", rusqlite::types::Value::Integer(1200)),
        ],
    );
    c.execute(
        "UPDATE clients SET goal_min_minutes = 3600 WHERE id = ?1",
        [&created],
    )
    .unwrap();

    backfill_legacy_goals(&c).unwrap();

    assert_eq!(goal_minutes(&c), vec![1200]);
}

#[test]
fn backfill_legacy_goals_is_atomic_per_client() {
    // A mid-client failure during the backfill must not leave the client
    // half-converted (one goal row committed, the legacy columns already
    // nulled or the second goal lost). A trigger aborts the second INSERT
    // for a client, so the failure comes from SQLite itself rather than a
    // mocked DB layer.
    let c = mem();
    let ws = rows::workspace(&c);
    let created = rows::client(&c, &ws);
    c.execute(
        "UPDATE clients SET goal_min_minutes = 3600, goal_desired_minutes = 4800 WHERE id = ?1",
        [&created],
    )
    .unwrap();

    c.execute_batch(
        "CREATE TRIGGER fail_second_goal_insert
         BEFORE INSERT ON client_goals
         WHEN (SELECT COUNT(*) FROM client_goals WHERE client_id = NEW.client_id) >= 1
         BEGIN SELECT RAISE(ABORT, 'forced failure for test'); END;",
    )
    .unwrap();

    let result = backfill_legacy_goals(&c);
    assert!(result.is_err(), "expected the forced second insert to fail");

    // Fully unconverted: no orphan goal row from the first INSERT, and
    // the legacy columns are still set (not nulled by a lost UPDATE).
    let goal_count: i64 = c
        .query_row(
            "SELECT COUNT(*) FROM client_goals WHERE client_id = ?1",
            [&created],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        goal_count, 0,
        "the first INSERT must have rolled back with the rest"
    );

    let (min, desired): (Option<i64>, Option<i64>) = c
        .query_row(
            "SELECT goal_min_minutes, goal_desired_minutes FROM clients WHERE id = ?1",
            [&created],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(min, Some(3600));
    assert_eq!(desired, Some(4800));

    // Remove the forced failure and confirm the client still converts
    // cleanly afterwards — the earlier failure didn't wedge it.
    c.execute_batch("DROP TRIGGER fail_second_goal_insert;")
        .unwrap();
    backfill_legacy_goals(&c).unwrap();
    assert_eq!(goal_minutes(&c), vec![3600, 4800]);
}

/// A database written before saved views carried a mode has the column
/// added in place, and its existing rows read back as Overview rather than
/// failing to map at all.
#[test]
fn legacy_saved_views_gain_the_mode_column() {
    let conn = Connection::open_in_memory().unwrap();
    init(&conn).unwrap();
    let ws = rows::workspace(&conn);

    // reproduce the pre-mode shape: drop the column back off the table
    conn.execute_batch("ALTER TABLE saved_views DROP COLUMN mode")
        .unwrap();
    conn.execute(
        "INSERT INTO saved_views (id, workspace_id, name, query_json, group_by, sort_order, created_at, updated_at, deleted_at)
         VALUES ('legacy', ?1, 'Old view', '{}', 'client', 0, '2026-01-01', '2026-01-01', NULL)",
        [&ws],
    )
    .unwrap();

    ensure_saved_view_mode_column(&conn).unwrap();

    let mode: String = conn
        .query_row("SELECT mode FROM saved_views", [], |r| r.get(0))
        .unwrap();
    assert_eq!(mode, "overview");
}

#[test]
fn a_fresh_database_lands_at_the_latest_version() {
    let c = mem();
    assert_eq!(
        crate::migrations::current_version(&c).unwrap(),
        crate::migrations::latest_version()
    );
    assert_eq!(count(&c, "workspaces"), 0);
}

#[test]
fn opening_a_current_database_a_second_time_is_a_no_op() {
    // The common path: the file this build itself wrote, opened again. It must
    // neither re-run anything nor lose a row.
    let c = mem();
    let ws = rows::workspace(&c);
    rows::client(&c, &ws);

    init(&c).unwrap();

    assert_eq!(
        crate::migrations::current_version(&c).unwrap(),
        crate::migrations::latest_version()
    );
    assert_eq!(count(&c, "clients"), 1, "data must survive");
}

#[test]
fn a_database_with_every_table_but_no_baseline_is_refused_untouched() {
    // A file written before the baseline mechanism: every table present, no
    // schema_version and no baseline_revision. It cannot be distinguished from
    // one whose tables are the *old* shape, because `CREATE TABLE IF NOT
    // EXISTS` would silently leave either as it is and then stamp it current.
    // So it is refused, and nothing is written to it.
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch(SCHEMA).unwrap();
    let ws = rows::workspace(&c);
    rows::client(&c, &ws);

    let err = init(&c).unwrap_err();

    assert!(
        err.to_lowercase().contains("move the file"),
        "the refusal must name a cure the user can reach: {err}"
    );
    assert_eq!(
        crate::migrations::current_version(&c).unwrap(),
        0,
        "a refused file must not be stamped"
    );
    assert_eq!(count(&c, "clients"), 1, "data must survive");
}

/// A database that already has its tables and its
/// `baseline_revision` stamp, but has not yet been through the runner. That is the one
/// shape in which migration 1 still runs against an existing file: a file with
/// tables and no stamp is refused outright (`migrations::migrate`), so this is
/// how the backfill's behaviour inside the runner's transaction is reachable.
fn stamped_but_unmigrated(conn: &Connection) {
    conn.execute_batch(SCHEMA).unwrap();
    conn.execute_batch("CREATE TABLE baseline_revision (revision INTEGER NOT NULL)")
        .unwrap();
    conn.execute(
        "INSERT INTO baseline_revision (revision) VALUES (?1)",
        [crate::migrations::BASELINE_REVISION],
    )
    .unwrap();
}

#[test]
fn a_legacy_goal_column_is_backfilled_by_migration_one() {
    // The legacy shape: a clients row still carrying its goal minutes in
    // the dead columns, and no schema_version table. Migration 1 runs the
    // backfill *inside* the runner's transaction, so anything the backfill
    // opens has to nest — a plain BEGIN would make this database
    // permanently unopenable, failing identically on every launch.
    let c = Connection::open_in_memory().unwrap();
    stamped_but_unmigrated(&c);
    let ws = rows::workspace(&c);
    let created = rows::client(&c, &ws);
    c.execute(
        "UPDATE clients SET goal_min_minutes = 3600, goal_desired_minutes = 4800 WHERE id = ?1",
        [&created],
    )
    .unwrap();

    init(&c).unwrap();

    assert_eq!(
        goal_minutes(&c),
        vec![3600, 4800],
        "migration 1 must convert the legacy columns into client_goals rows"
    );
    let (min, desired): (Option<i64>, Option<i64>) = c
        .query_row(
            "SELECT goal_min_minutes, goal_desired_minutes FROM clients WHERE id = ?1",
            [&created],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(min, None, "the legacy column must be cleared");
    assert_eq!(desired, None, "the legacy column must be cleared");
    assert_eq!(
        crate::migrations::current_version(&c).unwrap(),
        1,
        "the migration must have committed, not rolled back"
    );
}

#[test]
fn a_legacy_tasks_table_without_parent_id_still_migrates() {
    // schema.sql indexes tasks(parent_id); on a legacy table that index aborts
    // the batch unless the column is added first. This is the ordering that
    // `apply_baseline_schema` preserves.
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch(
        "CREATE TABLE tasks (
           id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL,
           estimate_minutes INTEGER, billable INTEGER NOT NULL DEFAULT 1,
           done INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
           sort_order INTEGER NOT NULL DEFAULT 0, hourly_rate_cents INTEGER,
           created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT)",
    )
    .unwrap();

    init(&c).unwrap();

    let cols: Vec<String> = c
        .prepare("PRAGMA table_info(tasks)")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert!(cols.iter().any(|name| name == "parent_id"));
}
