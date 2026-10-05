//! Migration 1, the refusals around it, and the schema's deferred foreign keys.

use super::*;

use crate::test_rows as rows;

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
