use super::*;

fn mem() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    init(&conn).unwrap();
    conn
}

/// Soft-delete a row the way the cascades do. There is no `delete_task`.
fn tombstone(conn: &Connection, table: &str, id: &str) {
    conn.execute(
        &format!("UPDATE {table} SET deleted_at='2026-01-01T00:00:00.000Z' WHERE id=?1"),
        [id],
    )
    .unwrap();
}

fn updated_at_of(conn: &Connection, table: &str, id: &str) -> String {
    conn.query_row(
        &format!("SELECT updated_at FROM {table} WHERE id=?1"),
        [id],
        |r| r.get(0),
    )
    .unwrap()
}

fn sample_workspace() -> NewWorkspace {
    NewWorkspace {
        name: "WS".into(),
        color: "#123456".into(),
        icon: String::new(),
        organization_id: None,
        hourly_rate_cents: None,
        currency: "EUR".into(),
        sort_order: 0,
    }
}

/// Create a workspace in `conn` and return its id, for tests that need a
/// valid `workspace_id` FK to attach clients/projects to.
fn make_workspace(conn: &Connection) -> String {
    create_workspace(conn, sample_workspace()).unwrap().id
}

/// Same fixture as `sample_workspace`, under the name the tag/saved-view
/// round-trip tests use — they need the full `Workspace` back, not just its id.
fn new_workspace_fixture() -> NewWorkspace {
    sample_workspace()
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
fn create_and_read_client_with_goals() {
    let conn = Connection::open_in_memory().unwrap();
    init(&conn).unwrap();
    let ws = make_workspace(&conn);
    let c = create_client(
        &conn,
        NewClient {
            workspace_id: ws,
            name: "Acme".into(),
            color: "#ff0000".into(),
            icon: String::new(),
            hourly_rate_cents: None,
            currency: "EUR".into(),
            lexware_contact_id: None,
            tax_type: "net".into(),
            tax_rate_percentage: 19.0,
            goals: vec![
                NewClientGoal {
                    id: None,
                    label: "Minimum".into(),
                    minutes: 3600,
                },
                NewClientGoal {
                    id: None,
                    label: "Stretch".into(),
                    minutes: 4800,
                },
            ],
        },
    )
    .unwrap();
    assert_eq!(
        c.goals.iter().map(|g| g.minutes).collect::<Vec<_>>(),
        vec![3600, 4800]
    );
    assert_eq!(c.goals[0].label, "Minimum");
    assert_eq!(c.goals[1].label, "Stretch");
}

#[test]
fn create_and_read_workspace_round_trip() {
    let conn = Connection::open_in_memory().unwrap();
    init(&conn).unwrap();

    let w = create_workspace(
        &conn,
        NewWorkspace {
            name: "Acme".into(),
            color: "#ff0000".into(),
            icon: String::new(),
            organization_id: None,
            hourly_rate_cents: None,
            currency: "EUR".into(),
            sort_order: 0,
        },
    )
    .unwrap();
    assert_eq!(w.organization_id, None);
    assert_eq!(w.currency, "EUR");
    assert_eq!(w.sort_order, 0);
    assert!(!w.archived);

    let fetched = get_workspace(&conn, &w.id).unwrap();
    assert_eq!(fetched.id, w.id);
    assert_eq!(fetched.name, "Acme");

    let w2 = create_workspace(
        &conn,
        NewWorkspace {
            name: "Beta".into(),
            color: "#00ff00".into(),
            icon: "rocket".into(),
            organization_id: Some("org-1".into()),
            hourly_rate_cents: Some(5000),
            currency: "USD".into(),
            sort_order: 3,
        },
    )
    .unwrap();
    assert_eq!(w2.organization_id, Some("org-1".to_string()));
    assert_eq!(w2.sort_order, 3);
    assert_eq!(list_workspaces(&conn).unwrap().len(), 2);

    let mut updated = w2.clone();
    updated.name = "Beta Renamed".into();
    let updated = update_workspace(&conn, updated, w2.clone()).unwrap();
    assert_eq!(updated.name, "Beta Renamed");

    archive_workspace(&conn, &w.id).unwrap();
    assert_eq!(list_workspaces(&conn).unwrap().len(), 1);
    assert_eq!(list_all_workspaces(&conn).unwrap().len(), 2);

    delete_workspace(&conn, &w2.id).unwrap();
    assert_eq!(list_all_workspaces(&conn).unwrap().len(), 1);
    assert!(delete_workspace(&conn, &w2.id).is_err());
}

#[test]
fn a_workspace_save_leaves_untouched_fields_alone() {
    let c = mem();
    let loaded = create_workspace(&c, new_workspace_fixture()).unwrap();
    c.execute(
        "UPDATE workspaces SET name = 'renamed elsewhere' WHERE id = ?1",
        [&loaded.id],
    )
    .unwrap();

    let saved = update_workspace(
        &c,
        Workspace {
            color: "#00ff00".into(),
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_eq!(saved.color, "#00ff00");
    assert_eq!(saved.name, "renamed elsewhere");
}

#[test]
fn clearing_a_nullable_field_is_a_real_change() {
    let c = mem();
    let mut fixture = new_workspace_fixture();
    fixture.hourly_rate_cents = Some(9500);
    let loaded = create_workspace(&c, fixture).unwrap();
    assert_eq!(loaded.hourly_rate_cents, Some(9500));

    let saved = update_workspace(
        &c,
        Workspace {
            hourly_rate_cents: None,
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_eq!(
        saved.hourly_rate_cents, None,
        "clearing a rate is an edit; a diff must not mistake None for 'absent'"
    );
}

#[test]
fn an_unchanged_workspace_save_does_not_bump_updated_at() {
    let c = mem();
    test_clock::freeze();
    let loaded = create_workspace(&c, new_workspace_fixture()).unwrap();
    test_clock::tick(); // an accidental write would now be visible

    let saved = update_workspace(&c, loaded.clone(), loaded.clone()).unwrap();

    assert_eq!(
        saved.updated_at, loaded.updated_at,
        "opening and closing a form must not itself produce a write"
    );
}

#[test]
fn a_changed_workspace_save_bumps_updated_at() {
    let c = mem();
    test_clock::freeze();
    let loaded = create_workspace(&c, new_workspace_fixture()).unwrap();
    test_clock::tick(); // so the save's timestamp differs from the create's

    let saved = update_workspace(
        &c,
        Workspace {
            color: "#abcdef".into(),
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_ne!(saved.updated_at, loaded.updated_at);
}

#[test]
fn delete_workspace_cascades_to_clients_projects_tasks_and_entries() {
    let c = mem();
    let ws = make_workspace(&c);
    let cust = create_client(&c, sample_client(&ws)).unwrap();
    let proj = create_project(
        &c,
        NewProject {
            workspace_id: ws.clone(),
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: Some(cust.id.clone()),
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    let task = create_task(
        &c,
        NewTask {
            project_id: proj.id.clone(),
            title: "Build".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap();
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();
    stop_timer(&c, &entry.id, 0, "device-a").unwrap();

    delete_workspace(&c, &ws).unwrap();

    assert_eq!(list_all_clients(&c).unwrap().len(), 0);
    assert_eq!(list_all_projects(&c).unwrap().len(), 0);
    assert_eq!(
        list_tasks(
            &c,
            TaskFilter {
                project_id: Some(proj.id.clone()),
                include_done: true
            },
        )
        .unwrap()
        .len(),
        0
    );
    assert!(get_running_entries(&c).unwrap().is_empty());
    assert!(list_entries_by_task(&c, &task.id).unwrap().is_empty());
}

#[test]
fn move_db_file_relocates_the_file() {
    let dir = std::env::temp_dir();
    let src = dir.join(format!("copy_src_{}.db", new_id()));
    let dst = dir.join(format!("copy_dst_{}.db", new_id()));
    std::fs::write(&src, b"hello").unwrap();

    move_db_file(&src, &dst).unwrap();

    assert!(!src.exists());
    assert_eq!(std::fs::read(&dst).unwrap(), b"hello");
    std::fs::remove_file(&dst).ok();
}

#[test]
fn move_db_file_refuses_to_overwrite_an_existing_destination() {
    // Belt and braces: `apply_pending_move` (lib.rs) already refuses a
    // taken target before ever calling this, but `rename` replaces an
    // existing destination outright, so this is the second, independent
    // guard against the same mistake — for whatever reason the first one
    // missed it (a file that appeared in between the two checks).
    let dir = std::env::temp_dir();
    let src = dir.join(format!("copy_src_{}.db", new_id()));
    let dst = dir.join(format!("copy_dst_{}.db", new_id()));
    std::fs::write(&src, b"original").unwrap();
    std::fs::write(&dst, b"already here").unwrap();

    let err = move_db_file(&src, &dst).unwrap_err();

    assert!(err.contains("already exists"), "{err}");
    assert_eq!(
        std::fs::read(&dst).unwrap(),
        b"already here",
        "the existing file at the destination must survive untouched"
    );
    assert_eq!(
        std::fs::read(&src).unwrap(),
        b"original",
        "the source must not have moved"
    );
    std::fs::remove_file(&src).ok();
    std::fs::remove_file(&dst).ok();
}

fn sample_client(workspace_id: &str) -> NewClient {
    NewClient {
        workspace_id: workspace_id.to_string(),
        name: "Acme".into(),
        color: "#ff0000".into(),
        icon: String::new(),
        hourly_rate_cents: None,
        currency: "EUR".into(),
        lexware_contact_id: None,
        tax_type: "net".into(),
        tax_rate_percentage: 19.0,
        goals: vec![],
    }
}

/// What a save actually receives: a `Client`, because there is no
/// `ClientUpdate` type in Rust — `db::update_client` takes `models::Client`
/// directly. Named so a test reads as "the form sends back what it loaded"
/// rather than an unexplained `.clone()`.
fn client_update_from(c: &Client) -> Client {
    c.clone()
}

fn make_project(conn: &Connection, workspace_id: &str) -> Project {
    let client = create_client(conn, sample_client(workspace_id)).unwrap();
    create_project(
        conn,
        NewProject {
            workspace_id: workspace_id.to_string(),
            client_id: Some(client.id),
            name: "Website".into(),
            color: "#00ff00".into(),
            hourly_rate_cents: None,
        },
    )
    .unwrap()
}

#[test]
fn creates_and_lists_client() {
    let c = mem();
    let ws = make_workspace(&c);
    let made = create_client(&c, sample_client(&ws)).unwrap();
    assert!(!made.id.is_empty());
    assert_eq!(made.currency, "EUR");
    assert!(!made.archived);
    assert_eq!(list_clients(&c).unwrap().len(), 1);
}

#[test]
fn client_carries_its_lexware_contact_and_tax_treatment() {
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.lexware_contact_id = Some("c-123".into());
    input.tax_type = "vatfree".into();
    input.tax_rate_percentage = 0.0;

    let created = create_client(&c, input).unwrap();
    assert_eq!(created.lexware_contact_id.as_deref(), Some("c-123"));
    assert_eq!(created.tax_type, "vatfree");
    assert_eq!(created.tax_rate_percentage, 0.0);

    let mut edited = created.clone();
    edited.lexware_contact_id = None;
    edited.tax_type = "gross".into();
    let updated = update_client(&c, edited, created.clone()).unwrap();
    assert!(updated.lexware_contact_id.is_none());
    assert_eq!(updated.tax_type, "gross");
}

#[test]
fn clearing_a_nullable_field_to_null_is_still_a_write() {
    // `None` must be written, not treated as "leave alone" — otherwise a
    // future refactor could special-case it as absent-therefore-unchanged,
    // and a hourly rate or Lexware link the user cleared would silently
    // stick around.
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.hourly_rate_cents = Some(5000);
    input.lexware_contact_id = Some("c-123".into());
    let created = create_client(&c, input).unwrap();
    test_clock::tick(); // an accidental write would now be visible

    let mut edited = created.clone();
    edited.hourly_rate_cents = None;
    edited.lexware_contact_id = None;
    let saved = update_client(&c, edited, created.clone()).unwrap();

    assert_eq!(saved.hourly_rate_cents, None);
    assert_eq!(saved.lexware_contact_id, None);
    assert_ne!(
        saved.updated_at, created.updated_at,
        "clearing a field to null is a real edit and must bump the clock"
    );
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
fn archived_client_hidden_from_list() {
    let c = mem();
    let ws = make_workspace(&c);
    let made = create_client(&c, sample_client(&ws)).unwrap();
    archive_client(&c, &made.id).unwrap();
    assert_eq!(list_clients(&c).unwrap().len(), 0);
}

#[test]
fn delete_client_cascades() {
    let c = mem();
    let ws = make_workspace(&c);
    let cust = create_client(&c, sample_client(&ws)).unwrap();
    let p = create_project(
        &c,
        NewProject {
            workspace_id: ws.clone(),
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: Some(cust.id.clone()),
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    let t = create_task(
        &c,
        NewTask {
            project_id: p.id.clone(),
            title: "Build".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap();
    let e = start_timer(&c, &t.id, "", "device-a").unwrap();
    stop_timer(&c, &e.id, 0, "device-a").unwrap();

    delete_client(&c, &cust.id).unwrap();

    assert_eq!(list_all_clients(&c).unwrap().len(), 0);
    assert_eq!(list_all_projects(&c).unwrap().len(), 0);
    assert_eq!(
        list_tasks(
            &c,
            TaskFilter {
                project_id: Some(p.id.clone()),
                include_done: true,
            },
        )
        .unwrap()
        .len(),
        0
    );
}

#[test]
fn wipe_all_data_clears_every_table() {
    let c = mem();
    let ws = make_workspace(&c);
    let cust = create_client(&c, sample_client(&ws)).unwrap();
    let p = create_project(
        &c,
        NewProject {
            workspace_id: ws.clone(),
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: Some(cust.id.clone()),
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    let t = create_task(
        &c,
        NewTask {
            project_id: p.id.clone(),
            title: "Build".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap();
    start_timer(&c, &t.id, "", "device-a").unwrap();

    wipe_all_data(&c).unwrap();

    assert_eq!(list_all_clients(&c).unwrap().len(), 0);
    assert_eq!(list_all_projects(&c).unwrap().len(), 0);
    assert_eq!(
        list_tasks(
            &c,
            TaskFilter {
                project_id: None,
                include_done: true,
            },
        )
        .unwrap()
        .len(),
        0
    );
    assert!(get_running_entries(&c).unwrap().is_empty());
}

/// `tags` and `saved_views` reference `workspaces(id)` without `ON DELETE
/// CASCADE`, so wiping without deleting them first would abort the final
/// `DELETE FROM workspaces` with a foreign-key violation.
#[test]
fn wipe_all_data_clears_tags_and_saved_views() {
    let c = mem();
    let ws = create_workspace(&c, new_workspace_fixture()).unwrap();
    create_tag(
        &c,
        NewTag {
            workspace_id: ws.id.clone(),
            name: "urgent".into(),
            color: "#ff0000".into(),
        },
    )
    .unwrap();
    create_saved_view(
        &c,
        NewSavedView {
            workspace_id: ws.id.clone(),
            name: "August retainer".into(),
            query_json: "{}".into(),
            group_by: "client".into(),
            mode: "overview".into(),
        },
    )
    .unwrap();

    wipe_all_data(&c).unwrap();

    assert!(list_all_tags(&c).unwrap().is_empty());
    assert!(list_saved_views(&c).unwrap().is_empty());
    assert!(list_all_workspaces(&c).unwrap().is_empty());
}

#[test]
fn rebuild_database_recreates_schema_and_clears_data() {
    let c = mem();
    // simulate schema drift: an OLD time_entries table missing duration_ms, with a row
    c.execute_batch(
        "DROP TABLE time_entries;
         CREATE TABLE time_entries (
           id TEXT PRIMARY KEY, task_id TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
           start_time TEXT NOT NULL, end_time TEXT,
           created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);",
    )
    .unwrap();
    c.execute(
        "INSERT INTO time_entries (id, task_id, note, start_time, end_time, created_at, updated_at, deleted_at)
         VALUES ('e1', 't1', '', '2026-06-01T08:00:00.000Z', NULL, '2026-06-01T08:00:00.000Z', '2026-06-01T08:00:00.000Z', NULL)",
        [],
    )
    .unwrap();
    let ws = make_workspace(&c);
    create_client(&c, sample_client(&ws)).unwrap();
    assert_eq!(list_all_clients(&c).unwrap().len(), 1);

    rebuild_database(&c).unwrap();

    // schema repaired: duration_ms is back
    let cols: Vec<String> = c
        .prepare("PRAGMA table_info(time_entries)")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert!(cols.iter().any(|name| name == "duration_ms"));
    // all data gone
    assert_eq!(list_all_clients(&c).unwrap().len(), 0);
    assert!(get_running_entries(&c).unwrap().is_empty());
}

#[test]
fn rebuild_database_drops_tags_and_saved_views() {
    let c = mem();
    let ws = create_workspace(&c, new_workspace_fixture()).unwrap();
    create_tag(
        &c,
        NewTag {
            workspace_id: ws.id.clone(),
            name: "urgent".into(),
            color: "#ff0000".into(),
        },
    )
    .unwrap();
    create_saved_view(
        &c,
        NewSavedView {
            workspace_id: ws.id.clone(),
            name: "August retainer".into(),
            query_json: "{}".into(),
            group_by: "client".into(),
            mode: "overview".into(),
        },
    )
    .unwrap();

    rebuild_database(&c).unwrap();

    assert!(list_all_tags(&c).unwrap().is_empty());
    assert!(list_saved_views(&c).unwrap().is_empty());
}

#[test]
fn project_client_is_nullable() {
    let c = mem();
    let ws = make_workspace(&c);
    let p = create_project(
        &c,
        NewProject {
            workspace_id: ws,
            name: "Internal".into(),
            color: "#00ff00".into(),
            client_id: None,
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    assert!(p.client_id.is_none());
}

#[test]
fn create_project_rejects_client_from_different_workspace() {
    let c = mem();
    let ws_a = make_workspace(&c);
    let ws_b = make_workspace(&c);
    let cust = create_client(&c, sample_client(&ws_a)).unwrap();

    let result = create_project(
        &c,
        NewProject {
            workspace_id: ws_b,
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: Some(cust.id),
            hourly_rate_cents: None,
        },
    );
    assert!(result.is_err());
}

#[test]
fn a_project_save_leaves_untouched_fields_alone() {
    let c = mem();
    let ws = make_workspace(&c);
    let loaded = make_project(&c, &ws);
    c.execute(
        "UPDATE projects SET name = 'renamed elsewhere' WHERE id = ?1",
        [&loaded.id],
    )
    .unwrap();

    let saved = update_project(
        &c,
        Project {
            color: "#00ff00".into(),
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_eq!(saved.color, "#00ff00");
    assert_eq!(saved.name, "renamed elsewhere");
}

#[test]
fn clearing_a_projects_nullable_client_id_is_a_real_change() {
    let c = mem();
    let ws = make_workspace(&c);
    // `make_project` gives the project a client; this test clears it.
    let loaded = make_project(&c, &ws);
    assert!(loaded.client_id.is_some());

    let saved = update_project(
        &c,
        Project {
            client_id: None,
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_eq!(
        saved.client_id, None,
        "detaching a client is an edit; a diff must not mistake None for 'absent'"
    );
}

#[test]
fn an_unchanged_project_save_does_not_bump_updated_at() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let loaded = make_project(&c, &ws);
    test_clock::tick(); // an accidental write would now be visible

    let saved = update_project(&c, loaded.clone(), loaded.clone()).unwrap();

    assert_eq!(saved.updated_at, loaded.updated_at);
}

#[test]
fn a_changed_project_save_bumps_updated_at() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let loaded = make_project(&c, &ws);
    test_clock::tick(); // an accidental write would now be visible

    let saved = update_project(
        &c,
        Project {
            archived: true,
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_ne!(saved.updated_at, loaded.updated_at);
}

fn project_with_task(c: &Connection) -> (String, String) {
    let ws = make_workspace(c);
    let p = create_project(
        c,
        NewProject {
            workspace_id: ws,
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: None,
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    let t = create_task(
        c,
        NewTask {
            project_id: p.id.clone(),
            title: "Build".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap();
    (p.id, t.id)
}

/// Client -> project -> task under `ws`, for tests that need a real task to
/// attach tags to. Mirrors the seeding `report_uses_effective_rate_project_over_client` uses.
fn seed_task(conn: &Connection, ws: &Workspace) -> Task {
    let client = create_client(conn, sample_client(&ws.id)).unwrap();
    let project = create_project(
        conn,
        NewProject {
            workspace_id: ws.id.clone(),
            name: "Website".into(),
            color: "#00ff00".into(),
            client_id: Some(client.id),
            hourly_rate_cents: Some(9000),
        },
    )
    .unwrap();
    create_task(
        conn,
        NewTask {
            project_id: project.id,
            title: "Build".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap()
}

/// `models::NewTask` has exactly these six fields. There is no `parent_id`
/// — `update_task` sets that later — and no `hourly_rate_cents`, because
/// `create_task` snapshots the rate from the project or its client. Do not
/// add either one to `NewTask` to make a fixture compile.
fn new_task_fixture(project_id: &str, title: &str) -> NewTask {
    NewTask {
        project_id: project_id.to_string(),
        title: title.to_string(),
        estimate_minutes: None,
        billable: true,
        notes: String::new(),
        tag_ids: vec![],
    }
}

/// The same client -> project -> task walk as `seed_task` just above, from
/// a workspace **id** rather than a `&Workspace`. Change one and change the
/// other.
fn make_task(conn: &Connection, workspace_id: &str) -> Task {
    let project = make_project(conn, workspace_id);
    create_task(conn, new_task_fixture(&project.id, "Write the spec")).unwrap()
}

// The next three tests pin defence-in-depth guards. Without them, each guard
// could be deleted with the rest of the suite still green.

#[test]
fn an_empty_set_clause_writes_nothing_at_all() {
    // Every caller checks `is_empty()` first, so this path is only reachable
    // by a future one that forgets. It must return "no rows changed" rather
    // than build `UPDATE tasks SET , updated_at=?1`, and it must not write
    // the timestamp on its own either.
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let before = updated_at_of(&c, "tasks", &task.id);
    test_clock::tick(); // an accidental write would now be visible

    let changed = SetClause::new().apply(&c, "tasks", &task.id, &now_iso());

    assert_eq!(changed, Ok(0));
    assert_eq!(updated_at_of(&c, "tasks", &task.id), before);
}

#[test]
fn a_no_change_save_of_a_deleted_task_is_refused() {
    // The caller loaded the task before another device deleted it. Nothing
    // to write, but "saved fine" is the wrong answer: the row is gone.
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let loaded = make_task(&c, &ws);
    tombstone(&c, "tasks", &loaded.id);
    let before = updated_at_of(&c, "tasks", &loaded.id);
    test_clock::tick(); // an accidental write would now be visible

    let err = update_task(&c, loaded.clone(), loaded.clone()).unwrap_err();

    assert!(err.contains("not found"), "{err}");
    assert_eq!(updated_at_of(&c, "tasks", &loaded.id), before);
}

#[test]
fn a_no_change_save_of_a_client_that_is_not_there_is_refused() {
    // The row is gone entirely — hard-deleted, or a stale id from a database
    // that was rebuilt. Nothing to write, but "saved fine" is the wrong
    // answer; the read `update_client` ends with is what refuses it. A
    // *soft-deleted* client is a different case and deliberately still
    // answers Ok — see the note where `update_client`'s branches end.
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let mut loaded = create_client(&c, sample_client(&ws)).unwrap();
    c.execute("DELETE FROM clients WHERE id = ?1", [&loaded.id])
        .unwrap();
    loaded.goals = vec![];

    let err = update_client(&c, loaded.clone(), loaded.clone()).unwrap_err();

    assert!(err.contains("not found"), "{err}");
}

#[test]
fn a_field_the_caller_did_not_touch_survives_another_devices_change() {
    let c = mem();
    let ws = make_workspace(&c);
    let loaded = make_task(&c, &ws);

    // Another device renames it. This is what sync would have written.
    c.execute(
        "UPDATE tasks SET title = 'renamed elsewhere' WHERE id = ?1",
        [&loaded.id],
    )
    .unwrap();

    // The user, whose store still holds the old title, edits only the notes.
    let edited = Task {
        notes: "a note".into(),
        ..loaded.clone()
    };
    let saved = update_task(&c, edited, loaded.clone()).unwrap();

    assert_eq!(saved.notes, "a note");
    assert_eq!(
        saved.title, "renamed elsewhere",
        "the title was never edited, so the save must not have written it"
    );
}

#[test]
fn a_save_that_changes_nothing_writes_nothing() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let loaded = make_task(&c, &ws);
    let before = get_task(&c, &loaded.id).unwrap().updated_at;
    test_clock::tick(); // an accidental write would now be visible

    let saved = update_task(&c, loaded.clone(), loaded.clone()).unwrap();

    assert_eq!(
        saved.updated_at, before,
        "an unchanged save must not even touch updated_at, or every form open \
         produces a sync upload"
    );
}

#[test]
fn a_field_edited_and_put_back_is_not_a_change() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let loaded = make_task(&c, &ws);
    let before = get_task(&c, &loaded.id).unwrap().updated_at;

    // typed something, then undid it
    let edited = Task {
        title: loaded.title.clone(),
        ..loaded.clone()
    };
    test_clock::tick(); // an accidental write would now be visible
    let saved = update_task(&c, edited, loaded.clone()).unwrap();

    assert_eq!(saved.updated_at, before);
}

#[test]
fn changing_one_field_bumps_updated_at() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let loaded = make_task(&c, &ws);
    test_clock::tick(); // so the save's timestamp differs from the create's

    let saved = update_task(
        &c,
        Task {
            done: true,
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert!(saved.done);
    assert_ne!(saved.updated_at, loaded.updated_at);
}

#[test]
fn a_tag_list_that_did_not_change_is_not_rewritten() {
    let c = mem();
    let ws = make_workspace(&c);
    let tag = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "billable".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    let task = make_task(&c, &ws);
    let loaded = update_task(
        &c,
        Task {
            tag_ids: vec![tag.id.clone()],
            ..task.clone()
        },
        task.clone(),
    )
    .unwrap();

    let saved = update_task(
        &c,
        Task {
            notes: "n".into(),
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_eq!(saved.tag_ids, vec![tag.id]);
}

#[test]
fn a_tag_another_device_added_survives_an_unrelated_save() {
    // Guards the skip in `update_task`: replace_task_tags must run only when
    // `t.tag_ids != baseline.tag_ids`, never on `t.tag_ids` alone. Without the
    // guard, a save built from a stale (untagged) snapshot would pass its own
    // empty tag_ids straight to `replace_task_tags` and delete a tag another
    // device added since this snapshot was loaded.
    let c = mem();
    let ws = make_workspace(&c);
    let tag = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "urgent".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    let loaded = make_task(&c, &ws); // loaded.tag_ids is empty

    // Another device tags it. This is what sync would have written.
    c.execute(
        "INSERT INTO task_tags (id, task_id, tag_id) VALUES (?1, ?2, ?3)",
        rusqlite::params![format!("{}:{}", loaded.id, tag.id), loaded.id, tag.id],
    )
    .unwrap();

    // The user, whose store still holds the untagged snapshot, edits only the notes.
    let edited = Task {
        notes: "a note".into(),
        ..loaded.clone()
    };
    let saved = update_task(&c, edited, loaded).unwrap();

    assert_eq!(saved.notes, "a note");
    assert_eq!(
        saved.tag_ids,
        vec![tag.id],
        "the tag list was never edited, so the save must not have overwritten it"
    );
}

#[test]
fn the_same_tags_in_a_different_order_are_not_a_change() {
    // `TagPicker` hands back the order the user clicked in: remove a tag and
    // put it back and the same set arrives reversed. That must not bump the
    // clock — sync would upload an edit nobody made.
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let a = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "a".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    let b = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "b".into(),
            color: "#222222".into(),
        },
    )
    .unwrap();
    let task = make_task(&c, &ws);
    let loaded = update_task(
        &c,
        Task {
            tag_ids: vec![a.id.clone(), b.id.clone()],
            ..task.clone()
        },
        task,
    )
    .unwrap();
    test_clock::tick(); // an accidental write would now be visible

    let mut reversed = loaded.tag_ids.clone();
    reversed.reverse();
    let saved = update_task(
        &c,
        Task {
            tag_ids: reversed,
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_eq!(
        saved.tag_ids, loaded.tag_ids,
        "the stored list is unchanged"
    );
    assert_eq!(saved.updated_at, loaded.updated_at, "and so is the clock");
}

#[test]
fn the_same_goals_in_a_different_order_are_not_a_change() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![
        NewClientGoal {
            id: None,
            label: "minimum".into(),
            minutes: 3600,
        },
        NewClientGoal {
            id: None,
            label: "target".into(),
            minutes: 4800,
        },
    ];
    let loaded = create_client(&c, input).unwrap();
    let goal_updated = updated_at_of(&c, "client_goals", &loaded.goals[0].id);
    test_clock::tick(); // an accidental write would now be visible

    let mut reversed = client_update_from(&loaded);
    reversed.goals.reverse();
    let saved = update_client(&c, reversed, client_update_from(&loaded)).unwrap();

    assert_eq!(saved.goals, loaded.goals, "the stored list is unchanged");
    assert_eq!(
        saved.updated_at, loaded.updated_at,
        "and so is the client's clock"
    );
    assert_eq!(
        updated_at_of(&c, "client_goals", &loaded.goals[0].id),
        goal_updated,
        "and so is the goal row's"
    );
}

#[test]
fn a_tag_only_change_still_bumps_updated_at() {
    // `task_tags` carries no timestamp of its own, so if a tag-only edit left
    // `tasks.updated_at` untouched, the change would be invisible to sync,
    // reporting, and the calendar — all of which read that column.
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let tag = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "billable".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    let loaded = make_task(&c, &ws);
    test_clock::tick(); // an accidental write would now be visible

    let saved = update_task(
        &c,
        Task {
            tag_ids: vec![tag.id.clone()],
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_eq!(saved.tag_ids, vec![tag.id]);
    assert_ne!(
        saved.updated_at, loaded.updated_at,
        "a tag list change is a change to the task, and must move its clock"
    );
}

#[test]
fn a_nullable_field_going_from_some_to_none_is_written() {
    // `None` must be written, not treated as "leave alone" — otherwise a
    // future refactor could special-case it as absent-therefore-unchanged.
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let with_values = update_task(
        &c,
        Task {
            estimate_minutes: Some(30),
            hourly_rate_cents: Some(500),
            ..task.clone()
        },
        task,
    )
    .unwrap();
    assert_eq!(with_values.estimate_minutes, Some(30));
    assert_eq!(with_values.hourly_rate_cents, Some(500));

    let cleared = update_task(
        &c,
        Task {
            estimate_minutes: None,
            hourly_rate_cents: None,
            ..with_values.clone()
        },
        with_values,
    )
    .unwrap();

    assert_eq!(cleared.estimate_minutes, None);
    assert_eq!(cleared.hourly_rate_cents, None);
}

#[test]
fn update_task_persists_grouping() {
    let c = mem();
    let (p, t_root) = project_with_task(&c);
    let t_child = create_task(
        &c,
        NewTask {
            project_id: p.clone(),
            title: "Second".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap()
    .id;

    let filter = || TaskFilter {
        project_id: Some(p.clone()),
        include_done: true,
    };
    let loaded = list_tasks(&c, filter())
        .unwrap()
        .into_iter()
        .find(|t| t.id == t_child)
        .unwrap();
    let mut child = loaded.clone();
    child.parent_id = Some(t_root.clone());
    update_task(&c, child, loaded).unwrap();

    let listed = list_tasks(&c, filter()).unwrap();
    let child = listed.iter().find(|t| t.id == t_child).unwrap();
    let root = listed.iter().find(|t| t.id == t_root).unwrap();
    assert_eq!(child.parent_id.as_deref(), Some(t_root.as_str()));
    assert_eq!(root.parent_id, None);
}

#[test]
fn update_tasks_writes_a_batch_in_one_transaction() {
    let c = mem();
    let (p, t_root) = project_with_task(&c);
    let t_child = create_task(
        &c,
        NewTask {
            project_id: p.clone(),
            title: "Second".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap()
    .id;

    let filter = || TaskFilter {
        project_id: Some(p.clone()),
        include_done: true,
    };
    let listed = list_tasks(&c, filter()).unwrap();
    let child = listed.iter().find(|t| t.id == t_child).unwrap().clone();
    let root = listed.iter().find(|t| t.id == t_root).unwrap().clone();
    let mut child_edit = child.clone();
    let mut root_edit = root.clone();
    child_edit.parent_id = Some(t_root.clone());
    root_edit.sort_order = 42;

    let out = update_tasks(&c, vec![(child_edit, child), (root_edit, root)]).unwrap();
    assert_eq!(out.len(), 2);

    let listed = list_tasks(&c, filter()).unwrap();
    assert_eq!(
        listed
            .iter()
            .find(|t| t.id == t_child)
            .unwrap()
            .parent_id
            .as_deref(),
        Some(t_root.as_str())
    );
    assert_eq!(
        listed.iter().find(|t| t.id == t_root).unwrap().sort_order,
        42
    );
}

#[test]
fn update_tasks_is_atomic_on_failure() {
    // one bogus id aborts the whole batch: the valid write must roll back
    let c = mem();
    let (p, t_root) = project_with_task(&c);
    let listed = list_tasks(
        &c,
        TaskFilter {
            project_id: Some(p.clone()),
            include_done: true,
        },
    )
    .unwrap();
    let root = listed.iter().find(|t| t.id == t_root).unwrap().clone();
    let mut renamed = root.clone();
    renamed.title = "Renamed".into();
    let mut bogus = renamed.clone();
    bogus.id = "nope".into();

    assert!(update_tasks(&c, vec![(renamed, root.clone()), (bogus, root)]).is_err());

    let listed = list_tasks(
        &c,
        TaskFilter {
            project_id: Some(p),
            include_done: true,
        },
    )
    .unwrap();
    assert_eq!(
        listed.iter().find(|t| t.id == t_root).unwrap().title,
        "Build"
    );
}

/// `list_tasks` takes a `TaskFilter`, not an Option, and the filter is moved,
/// so the ordering tests build a fresh one per call.
fn every_task() -> TaskFilter {
    TaskFilter {
        project_id: None,
        include_done: true,
    }
}

/// The ids of every task, sorted by `(created_at, id)` in Rust. Read straight
/// from the table with no ORDER BY, so this is an independent statement of the
/// order the tiebreak is supposed to produce rather than a second look at the
/// query plan's.
fn ids_by_created_at_then_id(conn: &Connection) -> Vec<String> {
    let mut rows: Vec<(String, String)> = conn
        .prepare("SELECT created_at, id FROM tasks")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    rows.sort();
    rows.into_iter().map(|(_, id)| id).collect()
}

#[test]
fn tasks_with_equal_sort_order_fall_back_to_created_at() {
    let c = mem();
    let ws = make_workspace(&c);
    let project = make_project(&c, &ws);
    let a = create_task(&c, new_task_fixture(&project.id, "a")).unwrap();
    let b = create_task(&c, new_task_fixture(&project.id, "b")).unwrap();
    // what two offline devices produce: the same sort_order
    c.execute("UPDATE tasks SET sort_order = 0", []).unwrap();
    // `b` was inserted second but is given the earlier created_at, so the
    // expected order is the reverse of the rowid order `ORDER BY sort_order`
    // alone returns. Asserting mere stability cannot tell the two apart:
    // SQLite hands back the same arbitrary order for the same query every time.
    c.execute(
        "UPDATE tasks SET created_at = '2026-01-02T00:00:00.000Z' WHERE id = ?1",
        [&a.id],
    )
    .unwrap();
    c.execute(
        "UPDATE tasks SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?1",
        [&b.id],
    )
    .unwrap();

    let listed: Vec<String> = list_tasks(&c, every_task())
        .unwrap()
        .into_iter()
        .map(|t| t.id)
        .collect();

    assert_eq!(
        listed,
        ids_by_created_at_then_id(&c),
        "equal sort_order must fall back to created_at then id, not to the query plan"
    );
    assert_eq!(
        listed,
        vec![b.id, a.id],
        "which here is the reverse of insertion order"
    );
}

#[test]
fn tasks_with_equal_sort_order_and_created_at_fall_back_to_the_id() {
    let c = mem();
    let ws = make_workspace(&c);
    let project = make_project(&c, &ws);
    // Ids chosen rather than generated: with random uuids the id tiebreak
    // agrees with the insertion order half the time, and the test would then
    // pass against `ORDER BY sort_order` by luck. 'zzz' is inserted first.
    for id in ["zzz", "aaa"] {
        c.execute(
            "INSERT INTO tasks (id, project_id, title, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?1, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
            rusqlite::params![id, project.id],
        )
        .unwrap();
    }

    let listed: Vec<String> = list_tasks(&c, every_task())
        .unwrap()
        .into_iter()
        .map(|t| t.id)
        .collect();

    assert_eq!(listed, ids_by_created_at_then_id(&c));
    assert_eq!(listed, vec!["aaa", "zzz"], "the id decides, not the rowid");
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
fn start_then_stop_sets_running_state() {
    let c = mem();
    let (_p, t) = project_with_task(&c);
    let run = start_timer(&c, &t, "first", "device-a").unwrap();
    assert!(run.end_time.is_none());
    assert_eq!(run.duration_ms, 0);
    assert_eq!(get_running_entries(&c).unwrap().len(), 1);
    let stopped = stop_timer(&c, &run.id, 0, "device-a").unwrap();
    assert!(stopped.end_time.is_some());
    assert!(get_running_entries(&c).unwrap().is_empty());
}

#[test]
fn create_entry_adds_finished_entry_without_stopping_running() {
    let c = mem();
    let (_p, t) = project_with_task(&c);
    let running = start_timer(&c, &t, "live", "device-a").unwrap();

    let manual = create_entry(
        &c,
        NewEntry {
            task_id: t.clone(),
            start_time: "2026-06-14T08:00:00.000Z".into(),
            end_time: "2026-06-14T09:30:00.000Z".into(),
            note: "manual".into(),
        },
    )
    .unwrap();
    assert!(manual.end_time.is_some());

    // the running timer is untouched
    let running_list = get_running_entries(&c).unwrap();
    assert_eq!(running_list.len(), 1);
    assert_eq!(running_list[0].id, running.id);
    assert_eq!(list_entries_by_task(&c, &t).unwrap().len(), 2);
}

#[test]
fn list_entries_by_task_returns_full_history_newest_first() {
    let c = mem();
    let (_p, t) = project_with_task(&c);
    let first = start_timer(&c, &t, "a", "device-a").unwrap();
    stop_timer(&c, &first.id, 0, "device-a").unwrap();
    let second = start_timer(&c, &t, "b", "device-a").unwrap();
    stop_timer(&c, &second.id, 0, "device-a").unwrap();

    let history = list_entries_by_task(&c, &t).unwrap();
    assert_eq!(history.len(), 2);
    // newest first
    assert_eq!(history[0].id, second.id);
    assert_eq!(history[1].id, first.id);

    // soft-deleted entries are excluded
    delete_entry(&c, &second.id).unwrap();
    let after = list_entries_by_task(&c, &t).unwrap();
    assert_eq!(after.len(), 1);
    assert_eq!(after[0].id, first.id);
}

#[test]
fn start_timer_does_not_stop_others() {
    let c = mem();
    let (_p, t) = project_with_task(&c);
    let a = start_timer(&c, &t, "a", "device-a").unwrap();
    let b = start_timer(&c, &t, "b", "device-a").unwrap();
    let running = get_running_entries(&c).unwrap();
    assert_eq!(running.len(), 2);
    assert!(running.iter().any(|e| e.id == a.id));
    assert!(running.iter().any(|e| e.id == b.id));
}

#[test]
fn stop_timer_persists_credited_duration() {
    let c = mem();
    let (_p, t) = project_with_task(&c);
    let a = start_timer(&c, &t, "a", "device-a").unwrap();
    assert_eq!(a.duration_ms, 0);
    let stopped = stop_timer(&c, &a.id, 1_800_000, "device-a").unwrap();
    assert!(stopped.end_time.is_some());
    assert_eq!(stopped.duration_ms, 1_800_000);
    assert!(get_running_entries(&c).unwrap().is_empty());
}

#[test]
fn set_entry_duration_banks_without_closing() {
    let c = mem();
    let (_p, t) = project_with_task(&c);
    let a = start_timer(&c, &t, "a", "device-a").unwrap();
    let banked = set_entry_duration(&c, &a.id, 500_000, "device-a").unwrap();
    assert!(banked.end_time.is_none());
    assert_eq!(banked.duration_ms, 500_000);
}

#[test]
fn create_entry_stores_full_duration() {
    let c = mem();
    let (_p, t) = project_with_task(&c);
    let e = create_entry(
        &c,
        NewEntry {
            task_id: t,
            start_time: "2026-06-14T08:00:00.000Z".into(),
            end_time: "2026-06-14T09:00:00.000Z".into(),
            note: String::new(),
        },
    )
    .unwrap();
    assert_eq!(e.duration_ms, 3_600_000);
}

#[test]
fn a_new_entry_carries_an_owner_and_heartbeat_field() {
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);

    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();

    assert_eq!(entry.owner_device_id.as_deref(), Some("device-a"));
    assert!(
        entry.heartbeat_at.is_some(),
        "the owner has just banked nothing, but it is alive"
    );
}

#[test]
fn a_manual_entry_has_no_owner() {
    // A finished entry typed in by hand was never running, so nothing owns it.
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);

    let entry = create_entry(
        &c,
        NewEntry {
            task_id: task.id.clone(),
            start_time: "2026-09-01T08:00:00.000Z".into(),
            end_time: "2026-09-01T09:00:00.000Z".into(),
            note: String::new(),
        },
    )
    .unwrap();

    assert!(entry.owner_device_id.is_none());
}

#[test]
fn only_the_owner_may_bank_a_running_entry() {
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();
    set_entry_duration(&c, &entry.id, 60_000, "device-a").unwrap();

    let err = set_entry_duration(&c, &entry.id, 5_000, "device-b").unwrap_err();

    assert!(
        err.to_lowercase().contains("owner"),
        "the reason must be legible: {err}"
    );
    assert_eq!(
        get_entry(&c, &entry.id).unwrap().duration_ms,
        60_000,
        "the non-owner's value must not have landed"
    );
}

/// `isOwnerRefusal` in the frontend's timer store tells a normal handover
/// from a genuine failure by matching this exact wording, not an error
/// code. The memory adapter mirrors this string verbatim (see
/// memoryAdapter.test.ts's matching pinned test); a loose "contains owner"
/// check, like the test above, would let the two wordings drift apart one
/// word at a time and never fail. This pins the literal, so a change to
/// either side alone fails a test.
#[test]
fn only_the_owner_may_bank_a_running_entry_pins_its_wording() {
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();
    set_entry_duration(&c, &entry.id, 60_000, "device-a").unwrap();

    let err = set_entry_duration(&c, &entry.id, 5_000, "device-b").unwrap_err();

    assert_eq!(
        err,
        format!(
            "entry {} is running on another device (owner device-a); \
             only its owner banks its duration",
            entry.id
        )
    );
}

#[test]
fn a_null_owner_running_entry_refuses_a_bank_too() {
    // A NULL owner does not mean "anyone may bank it": this command is
    // reachable from any renderer code, and a permitted write here would
    // also refresh `heartbeat_at`, making an unclaimed (or genuinely
    // abandoned) entry look alive and blocking the very claim that exists to
    // rescue it. Claim it first.
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();
    c.execute(
        "UPDATE time_entries SET owner_device_id = NULL, heartbeat_at = NULL WHERE id = ?1",
        [&entry.id],
    )
    .unwrap();

    let err = set_entry_duration(&c, &entry.id, 5_000, "device-b").unwrap_err();

    assert!(
        err.to_lowercase().contains("unclaimed"),
        "the reason must be legible: {err}"
    );
    let reloaded = get_entry(&c, &entry.id).unwrap();
    assert_eq!(reloaded.duration_ms, 0, "the write must not have landed");
    assert!(
        reloaded.heartbeat_at.is_none(),
        "a refused write must not resurrect the heartbeat"
    );
}

#[test]
fn banking_refreshes_the_owners_heartbeat() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();
    let first = entry.heartbeat_at.clone().unwrap();
    test_clock::tick();

    let banked = set_entry_duration(&c, &entry.id, 60_000, "device-a").unwrap();

    assert_ne!(banked.heartbeat_at.unwrap(), first);
}

#[test]
fn a_finished_entry_can_still_have_its_duration_corrected_by_any_device() {
    // Editing a past entry is not banking. Ownership only governs the live one.
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = create_entry(
        &c,
        NewEntry {
            task_id: task.id.clone(),
            start_time: "2026-09-01T08:00:00.000Z".into(),
            end_time: "2026-09-01T09:00:00.000Z".into(),
            note: String::new(),
        },
    )
    .unwrap();

    let fixed = set_entry_duration(&c, &entry.id, 1_800_000, "device-b").unwrap();

    assert_eq!(fixed.duration_ms, 1_800_000);
}

#[test]
fn a_silent_owner_can_be_taken_over_after_two_minutes() {
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();
    // eight missed beats
    c.execute(
        "UPDATE time_entries SET heartbeat_at = ?2 WHERE id = ?1",
        rusqlite::params![&entry.id, "2020-01-01T00:00:00.000Z"],
    )
    .unwrap();

    let claimed = claim_running_entry(&c, &entry.id, "device-b").unwrap();

    assert_eq!(claimed.owner_device_id.as_deref(), Some("device-b"));
    set_entry_duration(&c, &entry.id, 60_000, "device-b").expect("the new owner may bank");
}

#[test]
fn a_live_owner_cannot_be_taken_over() {
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();

    let err = claim_running_entry(&c, &entry.id, "device-b").unwrap_err();

    assert!(err.to_lowercase().contains("still"), "{err}");
    assert_eq!(
        get_entry(&c, &entry.id).unwrap().owner_device_id.as_deref(),
        Some("device-a")
    );
}

#[test]
fn claiming_an_entry_this_device_already_owns_is_a_harmless_no_op() {
    // Every beat re-attempts the claim while stale; this device's own,
    // still-live entry must not become an error on every one of them.
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();

    let claimed = claim_running_entry(&c, &entry.id, "device-a").unwrap();

    assert_eq!(claimed.owner_device_id.as_deref(), Some("device-a"));
}

#[test]
fn a_finished_entry_cannot_be_claimed() {
    // Nothing to maintain: a closed entry does not get "taken over".
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();
    stop_timer(&c, &entry.id, 60_000, "device-a").unwrap();

    let err = claim_running_entry(&c, &entry.id, "device-b").unwrap_err();

    assert!(err.to_lowercase().contains("not running"), "{err}");
}

#[test]
fn any_device_may_stop_a_running_entry() {
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();

    let stopped = stop_timer(&c, &entry.id, 60_000, "device-b").unwrap();

    assert!(
        stopped.end_time.is_some(),
        "stopping is a deliberate act, not a race"
    );
    assert_eq!(stopped.duration_ms, 60_000);
    assert!(get_running_entries(&c).unwrap().is_empty());
}

#[test]
fn a_running_entry_nobody_owns_can_be_claimed_at_once() {
    // The pre-ownership shape: an entry that was already running when the
    // upgrade landed has no owner. Nobody may bank it, so the first device to
    // notice must be able to adopt it without waiting out the silence window.
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();
    c.execute(
        "UPDATE time_entries SET owner_device_id = NULL, heartbeat_at = NULL WHERE id = ?1",
        [&entry.id],
    )
    .unwrap();

    let claimed = claim_running_entry(&c, &entry.id, "device-b").unwrap();

    assert_eq!(claimed.owner_device_id.as_deref(), Some("device-b"));
    set_entry_duration(&c, &entry.id, 60_000, "device-b").expect("the new owner may bank");
}

#[test]
fn stopping_clears_the_owner_and_the_heartbeat() {
    // A finished entry has no owner: history is editable from anywhere, and a
    // stale owner on a closed entry would make `claim_running_entry` reason
    // about a machine that stopped mattering.
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = start_timer(&c, &task.id, "", "device-a").unwrap();

    let stopped = stop_timer(&c, &entry.id, 60_000, "device-a").unwrap();

    assert!(stopped.owner_device_id.is_none());
    assert!(stopped.heartbeat_at.is_none());
}

#[test]
fn an_entry_save_leaves_a_note_the_dialog_did_not_touch_alone() {
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = create_entry(
        &c,
        NewEntry {
            task_id: task.id.clone(),
            start_time: "2026-09-01T08:00:00.000Z".into(),
            end_time: "2026-09-01T09:00:00.000Z".into(),
            note: "typed on the laptop".into(),
        },
    )
    .unwrap();
    let loaded = EntryPatch {
        start_time: entry.start_time.clone(),
        end_time: entry.end_time.clone(),
        note: entry.note.clone(),
        task_id: Some(entry.task_id.clone()),
    };

    // another device rewrites the note
    c.execute(
        "UPDATE time_entries SET note = 'edited elsewhere' WHERE id = ?1",
        [&entry.id],
    )
    .unwrap();

    // the dialog moves the end time only
    let edited = EntryPatch {
        end_time: Some("2026-09-01T09:30:00.000Z".into()),
        start_time: loaded.start_time.clone(),
        note: loaded.note.clone(),
        task_id: loaded.task_id.clone(),
    };
    let saved = update_entry(&c, &entry.id, edited, loaded).unwrap();

    assert_eq!(saved.end_time.as_deref(), Some("2026-09-01T09:30:00.000Z"));
    assert_eq!(
        saved.duration_ms, 5_400_000,
        "and the derived duration follows it"
    );
    assert_eq!(
        saved.note, "edited elsewhere",
        "the note was never edited in the dialog, so the save must not write it"
    );
}

#[test]
fn clearing_an_entrys_nullable_end_time_is_a_real_change() {
    // Reopening a finished entry (end_time -> None) must be written like any
    // other edit, not mistaken for "the field is absent so leave it alone".
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = create_entry(
        &c,
        NewEntry {
            task_id: task.id.clone(),
            start_time: "2026-09-01T08:00:00.000Z".into(),
            end_time: "2026-09-01T09:00:00.000Z".into(),
            note: String::new(),
        },
    )
    .unwrap();
    let loaded = EntryPatch {
        start_time: entry.start_time.clone(),
        end_time: entry.end_time.clone(),
        note: entry.note.clone(),
        task_id: Some(entry.task_id.clone()),
    };

    let reopened = EntryPatch {
        end_time: None,
        ..loaded.clone()
    };
    let saved = update_entry(&c, &entry.id, reopened, loaded).unwrap();

    assert_eq!(saved.end_time, None);
    assert_eq!(saved.duration_ms, 0);
}

#[test]
fn an_unchanged_entry_save_does_not_bump_updated_at() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = create_entry(
        &c,
        NewEntry {
            task_id: task.id.clone(),
            start_time: "2026-09-01T08:00:00.000Z".into(),
            end_time: "2026-09-01T09:00:00.000Z".into(),
            note: String::new(),
        },
    )
    .unwrap();
    let loaded = EntryPatch {
        start_time: entry.start_time.clone(),
        end_time: entry.end_time.clone(),
        note: entry.note.clone(),
        task_id: Some(entry.task_id.clone()),
    };
    test_clock::tick(); // an accidental write would now be visible

    let saved = update_entry(&c, &entry.id, loaded.clone(), loaded.clone()).unwrap();

    assert_eq!(saved.updated_at, entry.updated_at);
}

#[test]
fn a_divided_credit_survives_a_note_only_save_and_a_retime_still_recomputes() {
    // Under parallel tracking `duration_ms` is deliberately *not*
    // `end - start`: an hour of wall clock shared by two timers is banked as
    // half an hour each. `duration_of` compares what the two *patches* imply
    // instead of writing the column unconditionally, which is the only
    // reason an edit to the note leaves that credit alone — and the credit
    // is what the reports and the Lexware invoice bill.
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let entry = create_entry(
        &c,
        NewEntry {
            task_id: task.id.clone(),
            start_time: "2026-09-01T08:00:00.000Z".into(),
            end_time: "2026-09-01T09:00:00.000Z".into(),
            note: "teh report".into(),
        },
    )
    .unwrap();
    set_entry_duration(&c, &entry.id, 1_800_000, "device-x").unwrap();
    let loaded = EntryPatch {
        start_time: entry.start_time.clone(),
        end_time: entry.end_time.clone(),
        note: entry.note.clone(),
        task_id: Some(entry.task_id.clone()),
    };

    let saved = update_entry(
        &c,
        &entry.id,
        EntryPatch {
            note: "the report".into(),
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_eq!(saved.note, "the report");
    assert_eq!(
        saved.duration_ms, 1_800_000,
        "a note-only save must not recompute the divided credit — that doubles the bill"
    );

    // the other direction: a time the user really did move must recompute
    let retimed = update_entry(
        &c,
        &entry.id,
        EntryPatch {
            end_time: Some("2026-09-01T10:00:00.000Z".into()),
            ..loaded.clone()
        },
        loaded,
    )
    .unwrap();

    assert_eq!(
        retimed.duration_ms, 7_200_000,
        "a retime is the case duration_ms must follow the clock"
    );
}

#[test]
fn create_task_rejects_unknown_project() {
    let c = mem();
    assert!(create_task(
        &c,
        NewTask {
            project_id: "missing".into(),
            title: "x".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .is_err());
}

#[test]
fn list_tasks_filters_done() {
    let c = mem();
    let (p, t1) = project_with_task(&c);
    create_task(
        &c,
        NewTask {
            project_id: p.clone(),
            title: "Second".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap();
    set_task_done(&c, &t1, true).unwrap();
    let open = list_tasks(
        &c,
        TaskFilter {
            project_id: Some(p.clone()),
            include_done: false,
        },
    )
    .unwrap();
    assert_eq!(open.len(), 1);
    let all = list_tasks(
        &c,
        TaskFilter {
            project_id: Some(p),
            include_done: true,
        },
    )
    .unwrap();
    assert_eq!(all.len(), 2);
}

#[test]
fn list_all_clients_includes_archived() {
    let c = mem();
    let ws = make_workspace(&c);
    let a = create_client(&c, sample_client(&ws)).unwrap();
    let b = create_client(&c, sample_client(&ws)).unwrap();
    archive_client(&c, &b.id).unwrap();
    assert_eq!(list_clients(&c).unwrap().len(), 1);
    assert_eq!(list_all_clients(&c).unwrap().len(), 2);
    // sanity: the archived id is present
    assert!(list_all_clients(&c).unwrap().iter().any(|x| x.id == a.id));
}

#[test]
fn list_all_projects_includes_archived() {
    let c = mem();
    let ws = make_workspace(&c);
    let p = create_project(
        &c,
        NewProject {
            workspace_id: ws,
            name: "A".into(),
            color: "#00ff00".into(),
            client_id: None,
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    archive_project(&c, &p.id).unwrap();
    assert_eq!(list_projects(&c).unwrap().len(), 0);
    assert_eq!(list_all_projects(&c).unwrap().len(), 1);
}

#[test]
fn search_matches_and_blank_returns_empty() {
    let c = mem();
    let ws = make_workspace(&c);
    let cust = create_client(
        &c,
        NewClient {
            workspace_id: ws.clone(),
            name: "Acme Corp".into(),
            color: "#ff0000".into(),
            icon: String::new(),
            hourly_rate_cents: None,
            currency: "EUR".into(),
            lexware_contact_id: None,
            tax_type: "net".into(),
            tax_rate_percentage: 19.0,
            goals: vec![],
        },
    )
    .unwrap();
    let proj = create_project(
        &c,
        NewProject {
            workspace_id: ws,
            name: "Marketing Site".into(),
            color: "#00ff00".into(),
            client_id: Some(cust.id),
            hourly_rate_cents: None,
        },
    )
    .unwrap();
    create_task(
        &c,
        NewTask {
            project_id: proj.id.clone(),
            title: "Write copy".into(),
            estimate_minutes: None,
            billable: true,
            notes: String::new(),
            tag_ids: vec![],
        },
    )
    .unwrap();
    let hits = search(&c, "market").unwrap();
    assert!(hits.iter().any(|h| h.kind == "project" && h.id == proj.id));
    assert!(search(&c, "   ").unwrap().is_empty());
}

#[test]
fn client_goals_round_trip_sorted() {
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![
        NewClientGoal {
            id: None,
            label: "Stretch".into(),
            minutes: 6000,
        },
        NewClientGoal {
            id: None,
            label: "Minimum".into(),
            minutes: 3600,
        },
    ];
    let created = create_client(&c, input).unwrap();
    assert_eq!(
        created.goals.iter().map(|g| g.minutes).collect::<Vec<_>>(),
        vec![3600, 6000]
    );
    assert_eq!(created.goals[0].label, "Minimum");
    assert_eq!(created.goals[0].client_id, created.id);

    let listed = list_clients(&c).unwrap();
    assert_eq!(listed[0].goals.len(), 2);
}

#[test]
fn a_client_save_leaves_untouched_fields_alone() {
    let c = mem();
    let ws = make_workspace(&c);
    let created = create_client(&c, sample_client(&ws)).unwrap();
    let loaded = client_update_from(&created);

    // Another device renames it. This is what sync would have written.
    c.execute(
        "UPDATE clients SET name = 'renamed elsewhere' WHERE id = ?1",
        [&created.id],
    )
    .unwrap();

    // The user, whose store still holds the old name, edits only the colour.
    let mut edited = loaded.clone();
    edited.color = "#00ff00".into();
    let saved = update_client(&c, edited, loaded).unwrap();

    assert_eq!(saved.color, "#00ff00");
    assert_eq!(
        saved.name, "renamed elsewhere",
        "the name was never edited, so the save must not have written it"
    );
}

#[test]
fn a_client_save_that_changes_nothing_writes_nothing() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let created = create_client(&c, sample_client(&ws)).unwrap();
    let loaded = client_update_from(&created);
    test_clock::tick(); // an accidental write would now be visible

    let saved = update_client(&c, loaded.clone(), loaded.clone()).unwrap();

    assert_eq!(
        saved.updated_at, loaded.updated_at,
        "an unchanged save must not even touch updated_at, or every form open \
         produces a sync upload"
    );
}

#[test]
fn changing_one_client_field_bumps_updated_at() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let created = create_client(&c, sample_client(&ws)).unwrap();
    let loaded = client_update_from(&created);
    test_clock::tick(); // an accidental write would now be visible

    let mut edited = loaded.clone();
    edited.archived = true;
    let saved = update_client(&c, edited, loaded.clone()).unwrap();

    assert!(saved.archived);
    assert_ne!(saved.updated_at, loaded.updated_at);
}

#[test]
fn a_client_save_that_does_not_touch_goals_leaves_the_goal_rows_alone() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![NewClientGoal {
        id: None,
        label: "minimum".into(),
        minutes: 3600,
    }];
    let created = create_client(&c, input).unwrap();
    let loaded = client_update_from(&created);
    let goal_id = created.goals[0].id.clone();
    let goal_updated: String = c
        .query_row(
            "SELECT updated_at FROM client_goals WHERE id = ?1",
            [&goal_id],
            |r| r.get(0),
        )
        .unwrap();
    test_clock::tick(); // an accidental write would now be visible

    let mut edited = loaded.clone();
    edited.name = "Acme Ltd".into();
    update_client(&c, edited, loaded).unwrap();

    let after: String = c
        .query_row(
            "SELECT updated_at FROM client_goals WHERE id = ?1",
            [&goal_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        after, goal_updated,
        "an untouched goal must not be rewritten"
    );
}

#[test]
fn a_goal_another_device_added_survives_an_unrelated_client_save() {
    // Guards the skip in `update_client`: `replace_goals` must run only when
    // `c.goals != baseline.goals`, never unconditionally. Without the guard, a
    // save built from a stale (goal-less) snapshot would pass its own empty
    // goal list straight to `replace_goals` and delete a goal another device
    // added since this snapshot was loaded. This is the test that must fail
    // if the `goals_changed` guard is removed.
    let c = mem();
    let ws = make_workspace(&c);
    let created = create_client(&c, sample_client(&ws)).unwrap(); // no goals
    let loaded = client_update_from(&created); // loaded.goals is empty

    // Another device adds a goal. This is what sync would have written.
    let now = now_iso();
    c.execute(
        "INSERT INTO client_goals (id, client_id, label, minutes, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5, NULL)",
        rusqlite::params![new_id(), created.id, "minimum", 3600, now],
    )
    .unwrap();

    // The user, whose store still holds the goal-less snapshot, edits only the name.
    let mut edited = loaded.clone();
    edited.name = "Acme Ltd".into();
    let saved = update_client(&c, edited, loaded).unwrap();

    assert_eq!(saved.name, "Acme Ltd");
    assert_eq!(
        saved.goals.len(),
        1,
        "the goal list was never edited, so the save must not have overwritten it"
    );
}

#[test]
fn a_goal_only_change_still_bumps_the_clients_updated_at() {
    // `client_goals` rows carry their own timestamps, but the client's own
    // clock is what the reporting layer reads, so if a goals-only edit left
    // `clients.updated_at` untouched, the change would be invisible there.
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let created = create_client(&c, sample_client(&ws)).unwrap();
    let loaded = client_update_from(&created);
    test_clock::tick(); // an accidental write would now be visible

    let mut edited = loaded.clone();
    edited.goals = vec![ClientGoal {
        id: String::new(),
        client_id: String::new(),
        label: "minimum".into(),
        minutes: 3600,
    }];
    let saved = update_client(&c, edited, loaded.clone()).unwrap();

    assert_eq!(saved.goals.len(), 1);
    assert_ne!(
        saved.updated_at, loaded.updated_at,
        "a goal list change is a change to the client, and must move its clock"
    );
}

#[test]
fn a_goal_with_no_client_id_on_the_wire_is_still_recognized_as_unchanged() {
    // `ClientGoal`'s `PartialEq` deliberately ignores `client_id` (see
    // models.rs). The frontend's `NewClientGoal` never carries one, so an
    // untouched goal arrives here with `client_id` empty while `baseline` —
    // built from a previously loaded `Client` — still has the real one. If
    // the comparison the goal skip-guard uses ever started comparing
    // `client_id` too, this would start rewriting every goal on every save.
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![NewClientGoal {
        id: None,
        label: "minimum".into(),
        minutes: 3600,
    }];
    let created = create_client(&c, input).unwrap();
    let loaded = client_update_from(&created);
    let goal_id = created.goals[0].id.clone();
    let goal_updated: String = c
        .query_row(
            "SELECT updated_at FROM client_goals WHERE id = ?1",
            [&goal_id],
            |r| r.get(0),
        )
        .unwrap();
    test_clock::tick(); // an accidental write would now be visible

    // What the wire format actually sends: the goal's id survives, but
    // `client_id` deserializes as "" because `NewClientGoal` has no such field.
    let mut edited = loaded.clone();
    edited.goals = vec![ClientGoal {
        id: goal_id.clone(),
        client_id: String::new(),
        label: "minimum".into(),
        minutes: 3600,
    }];
    edited.name = "Acme Ltd".into();
    update_client(&c, edited, loaded).unwrap();

    let after: String = c
        .query_row(
            "SELECT updated_at FROM client_goals WHERE id = ?1",
            [&goal_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        after, goal_updated,
        "client_id noise from the wire format must not look like a goal edit"
    );
}

#[test]
fn update_client_replaces_the_goal_list() {
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![
        NewClientGoal {
            id: None,
            label: "a".into(),
            minutes: 3600,
        },
        NewClientGoal {
            id: None,
            label: "b".into(),
            minutes: 4800,
        },
    ];
    let created = create_client(&c, input).unwrap();
    let loaded = client_update_from(&created);
    let mut edited = created.clone();
    edited.goals.truncate(1);
    edited.goals[0].minutes = 5400;

    update_client(&c, edited, loaded).unwrap();

    let listed = list_clients(&c).unwrap();
    assert_eq!(listed[0].goals.len(), 1);
    assert_eq!(listed[0].goals[0].minutes, 5400);
}

#[test]
fn saving_a_client_twice_keeps_its_goal_ids() {
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![
        NewClientGoal {
            id: None,
            label: "minimum".into(),
            minutes: 3600,
        },
        NewClientGoal {
            id: None,
            label: "target".into(),
            minutes: 4800,
        },
    ];
    let created = create_client(&c, input).unwrap();
    let ids_before: Vec<String> = created.goals.iter().map(|g| g.id.clone()).collect();

    // The user edits the colour and saves. The form sends the goals back
    // unchanged, each carrying its id.
    let mut edit: Client = client_update_from(&created);
    edit.color = "#00ff00".into();
    let updated = update_client(&c, edit, client_update_from(&created)).unwrap();

    let ids_after: Vec<String> = updated.goals.iter().map(|g| g.id.clone()).collect();
    assert_eq!(
        ids_after, ids_before,
        "an untouched goal must keep its identity"
    );
    assert_eq!(updated.goals.len(), 2, "and must not be duplicated");
}

#[test]
fn a_removed_goal_goes_and_a_new_one_arrives() {
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![NewClientGoal {
        id: None,
        label: "minimum".into(),
        minutes: 3600,
    }];
    let created = create_client(&c, input).unwrap();
    let kept = created.goals[0].id.clone();

    let mut edit = client_update_from(&created);
    // `Client.goals` are `ClientGoal`, whose `id` is a `String`. A brand-new row
    // arrives from the form with an empty one — that is how "new" is expressed,
    // and `update_client` is where it is turned into `None`.
    edit.goals = vec![
        ClientGoal {
            id: kept.clone(),
            client_id: created.id.clone(),
            label: "minimum".into(),
            minutes: 3900,
        },
        ClientGoal {
            id: String::new(),
            client_id: created.id.clone(),
            label: "stretch".into(),
            minutes: 6000,
        },
    ];
    let updated = update_client(&c, edit, client_update_from(&created)).unwrap();

    assert_eq!(updated.goals.len(), 2);
    let minimum = updated
        .goals
        .iter()
        .find(|g| g.id == kept)
        .expect("kept goal survives");
    assert_eq!(minimum.minutes, 3900, "its value is updated in place");
}

#[test]
fn two_goals_added_in_one_save_both_land() {
    // Both arrive with an empty id, because that is what the form sends for a
    // new row. Treating "" as an id would insert the same primary key twice and
    // reject the whole save with a UNIQUE constraint failure.
    let c = mem();
    let ws = make_workspace(&c);
    let created = create_client(&c, sample_client(&ws)).unwrap();

    let mut edit = client_update_from(&created);
    edit.goals = vec![
        ClientGoal {
            id: String::new(),
            client_id: created.id.clone(),
            label: "minimum".into(),
            minutes: 3600,
        },
        ClientGoal {
            id: String::new(),
            client_id: created.id.clone(),
            label: "stretch".into(),
            minutes: 6000,
        },
    ];
    let updated = update_client(&c, edit, client_update_from(&created)).unwrap();

    assert_eq!(
        updated.goals.len(),
        2,
        "two new goals in one save must both insert"
    );
    assert_ne!(
        updated.goals[0].id, updated.goals[1].id,
        "with ids of their own"
    );
}

#[test]
fn a_removed_goal_is_soft_deleted_rather_than_erased() {
    // "Deleting wins" cannot express a row that is simply gone, so a goal the
    // user removed would come back from the other device on the next sync.
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![
        NewClientGoal {
            id: None,
            label: "minimum".into(),
            minutes: 3600,
        },
        NewClientGoal {
            id: None,
            label: "target".into(),
            minutes: 4800,
        },
    ];
    let created = create_client(&c, input).unwrap();
    let dropped = created
        .goals
        .iter()
        .find(|g| g.minutes == 4800)
        .unwrap()
        .id
        .clone();

    let mut edit = client_update_from(&created);
    edit.goals.retain(|g| g.minutes != 4800);
    let updated = update_client(&c, edit, client_update_from(&created)).unwrap();

    assert_eq!(updated.goals.len(), 1, "the app must not see it any more");
    let deleted: Option<String> = c
        .query_row(
            "SELECT deleted_at FROM client_goals WHERE id = ?1",
            [&dropped],
            |r| r.get(0),
        )
        .unwrap();
    assert!(
        deleted.is_some(),
        "but the row must survive so sync can express the delete"
    );
}

#[test]
fn a_stale_save_carrying_a_removed_goal_is_not_refused() {
    // A second window, a store that has not reloaded, or the other device once
    // sync lands: the payload still carries a goal this database has already
    // tombstoned. That must not refuse the whole client save with a raw
    // "UNIQUE constraint failed: client_goals.id" in front of the user.
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![NewClientGoal {
        id: None,
        label: "minimum".into(),
        minutes: 3600,
    }];
    let created = create_client(&c, input).unwrap();
    let removed = created.goals[0].id.clone();

    let mut drop_it = client_update_from(&created);
    drop_it.goals = vec![];
    update_client(&c, drop_it, client_update_from(&created)).unwrap();

    // the stale copy, still holding the goal
    let mut stale = client_update_from(&created);
    stale.name = "Renamed".into();
    let saved = update_client(&c, stale, client_update_from(&created))
        .expect("a stale goal must not refuse the save");

    assert_eq!(saved.name, "Renamed", "the rest of the save must land");
    assert!(
        saved.goals.is_empty(),
        "deleting wins: a tombstoned goal must not be revived"
    );
    let deleted: Option<String> = c
        .query_row(
            "SELECT deleted_at FROM client_goals WHERE id = ?1",
            [&removed],
            |r| r.get(0),
        )
        .unwrap();
    assert!(deleted.is_some(), "and must stay tombstoned");
}

#[test]
fn a_stale_save_that_edits_a_removed_goal_does_not_revive_it() {
    // The sibling test above renames the *client*, which leaves the goal
    // list equal to its baseline — so `goals_changed` is false and
    // `replace_goals` never runs. This is the case that actually reaches the
    // `ON CONFLICT … WHERE client_goals.deleted_at IS NULL` clause: the
    // stale window edits the goal it still believes exists.
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![NewClientGoal {
        id: None,
        label: "minimum".into(),
        minutes: 3600,
    }];
    let created = create_client(&c, input).unwrap();
    let removed = created.goals[0].id.clone();

    let mut drop_it = client_update_from(&created);
    drop_it.goals = vec![];
    update_client(&c, drop_it, client_update_from(&created)).unwrap();

    let mut stale = client_update_from(&created);
    stale.name = "Renamed".into();
    stale.goals = vec![ClientGoal {
        id: removed.clone(),
        client_id: created.id.clone(),
        label: "minimum".into(),
        minutes: 4800, // a real edit, so the goal list is genuinely touched
    }];
    let saved = update_client(&c, stale, client_update_from(&created)).unwrap();

    assert_eq!(saved.name, "Renamed", "the rest of the save must land");
    assert!(
        saved.goals.is_empty(),
        "deleting wins even against an edited resubmission"
    );
    let (deleted, minutes): (Option<String>, i64) = c
        .query_row(
            "SELECT deleted_at, minutes FROM client_goals WHERE id = ?1",
            [&removed],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert!(deleted.is_some(), "and the row must stay tombstoned");
    assert_eq!(
        minutes, 3600,
        "with nothing written into it on the way past"
    );
}

#[test]
fn a_goal_id_belonging_to_another_client_touches_neither() {
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![NewClientGoal {
        id: None,
        label: "theirs".into(),
        minutes: 3600,
    }];
    let other = create_client(&c, input).unwrap();
    let mine = create_client(&c, sample_client(&ws)).unwrap();

    let mut edit = client_update_from(&mine);
    edit.goals = vec![ClientGoal {
        id: other.goals[0].id.clone(),
        client_id: mine.id.clone(),
        label: "mine".into(),
        minutes: 6000,
    }];
    let saved = update_client(&c, edit, client_update_from(&mine))
        .expect("a foreign goal id must not refuse the save");

    assert!(saved.goals.is_empty(), "the foreign row is not adopted");
    let (label, minutes): (String, i64) = c
        .query_row(
            "SELECT label, minutes FROM client_goals WHERE id = ?1",
            [&other.goals[0].id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(
        (label.as_str(), minutes),
        ("theirs", 3600),
        "and one client's save must not overwrite another client's goal"
    );
}

#[test]
fn backfill_converts_legacy_goal_columns_into_rows_once() {
    let c = mem();
    let ws = make_workspace(&c);
    let created = create_client(&c, sample_client(&ws)).unwrap();
    // simulate a database written before goals became a list
    c.execute(
        "UPDATE clients SET goal_min_minutes = 3600, goal_desired_minutes = 4800 WHERE id = ?1",
        [&created.id],
    )
    .unwrap();

    backfill_legacy_goals(&c).unwrap();

    let listed = list_clients(&c).unwrap();
    assert_eq!(
        listed[0]
            .goals
            .iter()
            .map(|g| g.minutes)
            .collect::<Vec<_>>(),
        vec![3600, 4800]
    );
    assert_eq!(listed[0].goals[0].label, "");

    // the source columns are cleared, so a second run is a no-op
    backfill_legacy_goals(&c).unwrap();
    assert_eq!(list_clients(&c).unwrap()[0].goals.len(), 2);
}

#[test]
fn backfill_leaves_a_client_that_already_has_goals_alone() {
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![NewClientGoal {
        id: None,
        label: "mine".into(),
        minutes: 1200,
    }];
    let created = create_client(&c, input).unwrap();
    c.execute(
        "UPDATE clients SET goal_min_minutes = 3600 WHERE id = ?1",
        [&created.id],
    )
    .unwrap();

    backfill_legacy_goals(&c).unwrap();

    let listed = list_clients(&c).unwrap();
    assert_eq!(listed[0].goals.len(), 1);
    assert_eq!(listed[0].goals[0].minutes, 1200);
}

#[test]
fn backfill_legacy_goals_is_atomic_per_client() {
    // A mid-client failure during the backfill must not leave the client
    // half-converted (one goal row committed, the legacy columns already
    // nulled or the second goal lost). A trigger aborts the second INSERT
    // for a client, so the failure comes from SQLite itself rather than a
    // mocked DB layer.
    let c = mem();
    let ws = make_workspace(&c);
    let created = create_client(&c, sample_client(&ws)).unwrap();
    c.execute(
        "UPDATE clients SET goal_min_minutes = 3600, goal_desired_minutes = 4800 WHERE id = ?1",
        [&created.id],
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
            [&created.id],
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
            [&created.id],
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
    let listed = list_clients(&c).unwrap();
    assert_eq!(
        listed[0]
            .goals
            .iter()
            .map(|g| g.minutes)
            .collect::<Vec<_>>(),
        vec![3600, 4800]
    );
}

#[test]
fn update_client_goal_replacement_is_atomic_on_failure() {
    // replace_goals's soft-delete and INSERTs must be all-or-nothing. A
    // trigger aborts the second INSERT, so the soft-delete and the first
    // INSERT of the replacement both succeed before the failure; the client
    // must keep its ORIGINAL goal list rather than end up with zero goals or
    // a half-applied mix.
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![
        NewClientGoal {
            id: None,
            label: "old-a".into(),
            minutes: 3600,
        },
        NewClientGoal {
            id: None,
            label: "old-b".into(),
            minutes: 4800,
        },
    ];
    let created = create_client(&c, input).unwrap();
    let loaded = client_update_from(&created);

    // Count only the LIVE rows for this client: `replace_goals` soft-deletes
    // the old pair before inserting the replacements, so they are still
    // physically present (deleted_at set, not gone) when the inserts begin.
    // Counting every row — deleted or not — would see 2 already and abort on
    // the FIRST insert instead of the second, which stops proving that a
    // successful insert and a later failing one roll back together.
    c.execute_batch(
        "CREATE TRIGGER fail_second_goal_insert
         BEFORE INSERT ON client_goals
         WHEN (SELECT COUNT(*) FROM client_goals WHERE client_id = NEW.client_id AND deleted_at IS NULL) >= 1
         BEGIN SELECT RAISE(ABORT, 'forced failure for test'); END;",
    )
    .unwrap();

    let mut edited = created.clone();
    edited.goals = vec![
        ClientGoal {
            id: String::new(),
            client_id: String::new(),
            label: "new-a".into(),
            minutes: 1000,
        },
        ClientGoal {
            id: String::new(),
            client_id: String::new(),
            label: "new-b".into(),
            minutes: 2000,
        },
    ];
    let result = update_client(&c, edited, loaded);
    assert!(result.is_err(), "expected the forced second insert to fail");

    c.execute_batch("DROP TRIGGER fail_second_goal_insert;")
        .unwrap();

    let listed = list_clients(&c).unwrap();
    assert_eq!(
        listed[0]
            .goals
            .iter()
            .map(|g| g.minutes)
            .collect::<Vec<_>>(),
        vec![3600, 4800],
        "a failed replacement must leave the original goals intact, not zero or a partial mix"
    );
}

#[test]
fn rebuild_database_drops_client_goals() {
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![NewClientGoal {
        id: None,
        label: "a".into(),
        minutes: 3600,
    }];
    create_client(&c, input).unwrap();

    rebuild_database(&c).unwrap();

    let remaining: i64 = c
        .query_row("SELECT COUNT(*) FROM client_goals", [], |r| r.get(0))
        .unwrap();
    assert_eq!(remaining, 0);
}

#[test]
fn rebuild_database_leaves_the_file_at_the_latest_version() {
    let c = mem();
    let ws = make_workspace(&c);
    let client = create_client(&c, sample_client(&ws)).unwrap();
    create_invoice_export(&c, sample_invoice_export(&client.id)).unwrap();

    rebuild_database(&c).unwrap();

    assert_eq!(
        crate::migrations::current_version(&c).unwrap(),
        crate::migrations::latest_version()
    );
    // the tables are really there, not merely recorded as migrated
    assert_eq!(list_all_clients(&c).unwrap().len(), 0);
    assert_eq!(list_all_workspaces(&c).unwrap().len(), 0);
    // "Empty" has to mean empty: invoice_exports references clients(id),
    // and it is the guard against billing a month twice. Left behind, it
    // points at clients that no longer exist and silently blocks an export.
    assert_eq!(
        count_rows(&c, "invoice_exports"),
        0,
        "a rebuilt database must not keep invoice exports"
    );
}

#[test]
fn rebuild_database_restamps_the_baseline_revision() {
    let c = mem();
    // a file built from an older schema.sql, which is what rebuild exists to fix
    c.execute(
        "UPDATE baseline_revision SET revision = ?1",
        [crate::migrations::BASELINE_REVISION - 1],
    )
    .unwrap();

    rebuild_database(&c).unwrap();

    assert_eq!(
        crate::migrations::stored_baseline(&c).unwrap(),
        Some(crate::migrations::BASELINE_REVISION),
        "rebuilding is the documented recovery, so it must actually recover"
    );
    // and the database is usable, not merely restamped
    assert_eq!(list_all_workspaces(&c).unwrap().len(), 0);
}

#[test]
fn rebuild_database_reenables_foreign_keys_when_the_drop_batch_fails() {
    // Turn `tags` into something `DROP TABLE` cannot touch, so the batch
    // that opens "PRAGMA foreign_keys = OFF;" fails partway through —
    // before `init()` ever runs to turn it back on.
    let c = mem();
    c.execute_batch("DROP TABLE tags; CREATE VIEW tags AS SELECT 1 AS id;")
        .unwrap();

    let err = rebuild_database(&c).unwrap_err();
    assert!(err.to_lowercase().contains("view"), "{err}");

    let fk_on: i64 = c
        .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        fk_on, 1,
        "foreign_keys must be re-enabled even when the rebuild fails partway"
    );
}

#[test]
fn wipe_all_data_clears_invoice_exports() {
    let c = mem();
    let ws = make_workspace(&c);
    let client = create_client(&c, sample_client(&ws)).unwrap();
    create_invoice_export(&c, sample_invoice_export(&client.id)).unwrap();

    wipe_all_data(&c).unwrap();

    assert_eq!(
        count_rows(&c, "invoice_exports"),
        0,
        "dropping all data must drop the export history with it"
    );
}

#[test]
fn wipe_all_data_clears_sync_rejections() {
    let c = mem();
    c.execute(
        "INSERT INTO sync_rejections (table_name, row_id, op, code, reason, rejected_at)
         VALUES ('workspaces', 'w1', 'PUT', 400, 'bad', '2026-01-01T00:00:00.000Z')",
        [],
    )
    .unwrap();

    wipe_all_data(&c).unwrap();

    assert_eq!(
        count_rows(&c, "sync_rejections"),
        0,
        "rebuild treats the rejection log as data; wipe must clear it too"
    );
}

#[test]
fn wipe_synced_data_keeps_sync_rejections_and_clears_the_rows() {
    let c = mem();
    let ws = make_workspace(&c);
    create_client(&c, sample_client(&ws)).unwrap();
    c.execute(
        "INSERT INTO sync_rejections (table_name, row_id, op, code, reason, rejected_at)
         VALUES ('workspaces', 'w1', 'PUT', 0, 'kept', '2026-01-01T00:00:00.000Z')",
        [],
    )
    .unwrap();

    wipe_synced_data(&c).unwrap();

    assert_eq!(count_rows(&c, "workspaces"), 0);
    assert_eq!(count_rows(&c, "clients"), 0);
    assert_eq!(
        count_rows(&c, "sync_rejections"),
        1,
        "the not-saved list stays"
    );
}

// ---- wipe/rebuild vs. sync's CRUD triggers ----
//
// These four need a real database under PowerSync — `ps_crud` and
// `powersync_create_raw_table_crud_trigger` exist only there, the same
// reason `sync::triggers`'s own tests open one instead of using `mem()`.

#[tokio::test]
async fn wipe_refuses_while_triggers_exist_and_deletes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let opened = open(dir.path().join("z.db")).await.unwrap();
    let conn = opened.db.writer().await.unwrap();
    crate::sync::triggers::install(&conn).unwrap();
    let ws = make_workspace(&conn);
    conn.execute("DELETE FROM ps_crud", []).unwrap(); // only what the refused wipe would add counts

    let err = wipe_all_data(&conn).unwrap_err();
    assert!(err.starts_with("SYNC_ACTIVE"), "{err}");

    assert_eq!(
        list_all_workspaces(&conn).unwrap().len(),
        1,
        "the workspace must survive the refusal"
    );
    assert_eq!(get_workspace(&conn, &ws).unwrap().id, ws);
    let queued_deletes: i64 = conn
        .query_row(
            "SELECT count(*) FROM ps_crud WHERE data LIKE '%\"op\":\"DELETE\"%'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        queued_deletes, 0,
        "a refused wipe must not queue anything to delete on other devices"
    );
}

#[tokio::test]
async fn wipe_works_when_signed_out() {
    let dir = tempfile::tempdir().unwrap();
    let opened = open(dir.path().join("z.db")).await.unwrap();
    let conn = opened.db.writer().await.unwrap();
    assert!(!crate::sync::triggers::installed(&conn).unwrap());
    let ws = make_workspace(&conn);
    create_client(&conn, sample_client(&ws)).unwrap();

    wipe_all_data(&conn).unwrap();

    assert!(list_all_workspaces(&conn).unwrap().is_empty());
    assert!(list_all_clients(&conn).unwrap().is_empty());
}

#[tokio::test]
async fn rebuild_keeps_triggers_that_existed() {
    let dir = tempfile::tempdir().unwrap();
    let opened = open(dir.path().join("z.db")).await.unwrap();
    let conn = opened.db.writer().await.unwrap();
    crate::sync::triggers::install(&conn).unwrap();

    rebuild_database(&conn).unwrap();

    assert!(crate::sync::triggers::installed(&conn).unwrap());
    for table in crate::sync::schema::SYNCED_TABLES {
        let total: i64 = ["insert", "update", "delete"]
            .iter()
            .map(|op| {
                conn.query_row(
                    "SELECT count(*) FROM sqlite_master WHERE type = 'trigger' AND name = ?1",
                    [format!("sync_crud_{table}_{op}")],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap()
            })
            .sum();
        assert_eq!(total, 3, "{table}");
    }
}

#[tokio::test]
async fn rebuild_does_not_create_triggers_that_did_not_exist() {
    let dir = tempfile::tempdir().unwrap();
    let opened = open(dir.path().join("z.db")).await.unwrap();
    let conn = opened.db.writer().await.unwrap();
    assert!(!crate::sync::triggers::installed(&conn).unwrap());

    rebuild_database(&conn).unwrap();

    assert!(!crate::sync::triggers::installed(&conn).unwrap());
}

#[tokio::test]
async fn a_refused_save_does_not_wedge_the_writer_for_later_commands() {
    // Every FK is DEFERRABLE INITIALLY DEFERRED, so a violation surfaces
    // only at `with_savepoint`'s RELEASE, in the Ok branch. Without a
    // rollback there, the transaction this SAVEPOINT opened stays open on
    // the shared writer: later writes on it are invisible to the read-only
    // pool, and the next command that opens its own transaction fails
    // "cannot start a transaction within a transaction". A single in-memory
    // connection cannot show either symptom, so this needs a real
    // PowerSync-opened database.
    let dir = tempfile::tempdir().unwrap();
    let opened = open(dir.path().join("z.db")).await.unwrap();
    let conn = opened.db.writer().await.unwrap();
    let ws = make_workspace(&conn);
    let task = make_task(&conn, &ws);

    update_task(
        &conn,
        Task {
            tag_ids: vec!["nope".into()],
            ..task.clone()
        },
        task.clone(),
    )
    .expect_err("a bogus tag id must still be refused");
    assert!(
        conn.is_autocommit(),
        "the refusal must not leave the writer inside an open transaction"
    );

    // A write right after the refusal must reach a reader — proof the
    // earlier save did not leave a transaction open that swallows commits
    // made afterwards on the same writer.
    let renamed = update_task(
        &conn,
        Task {
            title: "Renamed".into(),
            ..task.clone()
        },
        task.clone(),
    )
    .expect("an unrelated save right after the refusal must succeed");
    let reader = opened.db.reader().await.unwrap();
    assert_eq!(
        get_task(&reader, &renamed.id).unwrap().title,
        "Renamed",
        "a reader must see a write made after the refused save"
    );

    // The next batch write must not fail "cannot start a transaction
    // within a transaction" — the symptom of a leftover open transaction.
    let loaded = get_task(&conn, &task.id).unwrap();
    let updated = update_tasks(
        &conn,
        vec![(
            Task {
                done: true,
                ..loaded.clone()
            },
            loaded,
        )],
    )
    .expect("update_tasks must still be able to open its own transaction");
    assert!(updated[0].done);
}

#[test]
fn a_client_goal_carries_timestamps() {
    let c = mem();
    let ws = make_workspace(&c);
    let mut input = sample_client(&ws);
    input.goals = vec![NewClientGoal {
        id: None,
        label: "minimum".into(),
        minutes: 3600,
    }];

    let client = create_client(&c, input).unwrap();

    let (updated, deleted): (String, Option<String>) = c
        .query_row(
            "SELECT updated_at, deleted_at FROM client_goals WHERE client_id = ?1",
            [&client.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert!(!updated.is_empty());
    assert!(deleted.is_none());
}

#[test]
fn an_invoice_export_carries_timestamps() {
    let c = mem();
    let ws = make_workspace(&c);
    let client = create_client(&c, sample_client(&ws)).unwrap();

    let export = create_invoice_export(
        &c,
        NewInvoiceExport {
            client_id: client.id.clone(),
            month: "2026-09".into(),
            provider: "lexware".into(),
            external_id: "lx-1".into(),
            total_cents: 120_000,
            currency: "EUR".into(),
        },
    )
    .unwrap();

    assert!(!export.updated_at.is_empty());
    assert!(export.deleted_at.is_none());
}

fn sample_invoice_export(client_id: &str) -> NewInvoiceExport {
    NewInvoiceExport {
        client_id: client_id.to_string(),
        month: "2026-09".into(),
        provider: "lexware".into(),
        external_id: "inv-1".into(),
        total_cents: 123_456,
        currency: "EUR".into(),
    }
}

fn count_rows(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

#[test]
fn tags_round_trip_and_task_tags_cascade() {
    let conn = Connection::open_in_memory().unwrap();
    init(&conn).unwrap();
    let ws = create_workspace(&conn, new_workspace_fixture()).unwrap();
    let task = seed_task(&conn, &ws);

    let tag = create_tag(
        &conn,
        NewTag {
            workspace_id: ws.id.clone(),
            name: "urgent".into(),
            color: "#ff0000".into(),
        },
    )
    .unwrap();

    let mut updated = task.clone();
    updated.tag_ids = vec![tag.id.clone()];
    let saved = update_task(&conn, updated, task.clone()).unwrap();
    assert_eq!(saved.tag_ids, vec![tag.id.clone()]);

    // reading the task back carries the tag ids
    let reread = list_tasks(
        &conn,
        TaskFilter {
            project_id: None,
            include_done: false,
        },
    )
    .unwrap();
    assert_eq!(reread[0].tag_ids, vec![tag.id.clone()]);

    // replacing wholesale with an empty list clears the join rows
    let mut cleared = saved.clone();
    cleared.tag_ids = vec![];
    let after_clear = update_task(&conn, cleared, saved).unwrap();
    assert!(after_clear.tag_ids.is_empty());

    // deleting a tag removes its join rows rather than orphaning them; the
    // baseline here is `after_clear`, not `saved` — the DB has moved on since
    // `saved`, and diffing against a stale baseline would find no tag change
    // and skip re-adding the tag this assertion needs in place.
    let mut retagged = after_clear.clone();
    retagged.tag_ids = vec![tag.id.clone()];
    update_task(&conn, retagged, after_clear).unwrap();
    delete_tag(&conn, &tag.id).unwrap();
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM task_tags", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 0);
}

#[test]
fn deleting_a_tag_soft_deletes_it_and_drops_its_task_links() {
    let c = mem();
    let ws = make_workspace(&c);
    let tag = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "billable".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    let task = make_task(&c, &ws);
    update_task(
        &c,
        Task {
            tag_ids: vec![tag.id.clone()],
            ..task.clone()
        },
        task.clone(),
    )
    .unwrap();

    delete_tag(&c, &tag.id).unwrap();

    // gone from every list the UI uses
    assert!(list_tags(&c).unwrap().is_empty());
    assert!(list_all_tags(&c).unwrap().is_empty());
    // the row survives, marked
    let deleted: Option<String> = c
        .query_row(
            "SELECT deleted_at FROM tags WHERE id = ?1",
            [&tag.id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(
        deleted.is_some(),
        "the row must survive so sync can express the delete"
    );
    // no task still claims it
    let pairs: i64 = c
        .query_row(
            "SELECT count(*) FROM task_tags WHERE tag_id = ?1",
            [&tag.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(pairs, 0);
    assert!(get_task(&c, &task.id).unwrap().tag_ids.is_empty());
}

#[test]
fn a_task_cannot_be_tagged_with_a_deleted_tag() {
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let tag = deleted_tag(&c, &ws);

    let saved = update_task(
        &c,
        Task {
            tag_ids: vec![tag.id.clone()],
            ..task.clone()
        },
        task,
    )
    .unwrap();

    assert!(
        saved.tag_ids.is_empty(),
        "the tag is gone as far as the app is concerned"
    );
    let pairs: i64 = c
        .query_row(
            "SELECT count(*) FROM task_tags WHERE tag_id = ?1",
            [&tag.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        pairs, 0,
        "and no row may be left pointing at it for sync to carry"
    );
}

#[test]
fn a_tag_id_with_no_tag_behind_it_is_still_refused() {
    // Skipping a deleted tag must not turn a bogus id into silence: that one
    // is still the foreign key's to reject.
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);

    assert!(update_task(
        &c,
        Task {
            tag_ids: vec!["nope".into()],
            ..task.clone()
        },
        task
    )
    .is_err());
    // Every FK is DEFERRABLE INITIALLY DEFERRED, so this violation surfaces
    // only at with_savepoint's RELEASE. If that failure is not rolled back,
    // the connection is left inside an open transaction.
    assert!(
        c.is_autocommit(),
        "a refused save must not leave the connection inside an open transaction"
    );
}

#[test]
fn the_same_tag_twice_in_one_save_does_not_refuse_it() {
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);
    let tag = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "urgent".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();

    let saved = update_task(
        &c,
        Task {
            tag_ids: vec![tag.id.clone(), tag.id.clone()],
            ..task.clone()
        },
        task,
    )
    .expect("a duplicated tag id must not refuse the whole task save");

    assert_eq!(saved.tag_ids, vec![tag.id]);
}

#[test]
fn deleting_a_tag_that_does_not_exist_is_an_error() {
    let c = mem();
    assert!(delete_tag(&c, "nope").is_err());
}

/// The stored `(name, updated_at)` of a tag, deleted or not, so a test can
/// assert a refused write left the row exactly as it was.
fn tag_row(conn: &Connection, id: &str) -> (String, String) {
    conn.query_row(
        "SELECT name, updated_at FROM tags WHERE id = ?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .unwrap()
}

fn deleted_tag(conn: &Connection, workspace_id: &str) -> Tag {
    let tag = create_tag(
        conn,
        NewTag {
            workspace_id: workspace_id.to_string(),
            name: "urgent".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    delete_tag(conn, &tag.id).unwrap();
    tag
}

#[test]
fn updating_a_deleted_tag_changes_nothing() {
    let c = mem();
    let ws = make_workspace(&c);
    let tag = deleted_tag(&c, &ws);
    let before = tag_row(&c, &tag.id);

    let err = update_tag(
        &c,
        Tag {
            name: "renamed".into(),
            ..tag.clone()
        },
        tag.clone(),
    )
    .unwrap_err();

    assert!(err.contains("not found"), "{err}");
    assert_eq!(
        tag_row(&c, &tag.id),
        before,
        "a refused write must not reach the row: renaming a tombstone also \
         bumps its updated_at, which 'the later arrival wins' would carry"
    );
}

#[test]
fn a_tag_save_leaves_untouched_fields_alone() {
    let c = mem();
    let ws = make_workspace(&c);
    let loaded = create_tag(
        &c,
        NewTag {
            workspace_id: ws,
            name: "urgent".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    c.execute(
        "UPDATE tags SET name = 'renamed elsewhere' WHERE id = ?1",
        [&loaded.id],
    )
    .unwrap();

    let saved = update_tag(
        &c,
        Tag {
            color: "#00ff00".into(),
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_eq!(saved.color, "#00ff00");
    assert_eq!(saved.name, "renamed elsewhere");
}

#[test]
fn an_unchanged_tag_save_does_not_bump_updated_at() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let loaded = create_tag(
        &c,
        NewTag {
            workspace_id: ws,
            name: "urgent".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    test_clock::tick(); // an accidental write would now be visible

    let saved = update_tag(&c, loaded.clone(), loaded.clone()).unwrap();

    assert_eq!(saved.updated_at, loaded.updated_at);
}

#[test]
fn a_changed_tag_save_bumps_updated_at() {
    let c = mem();
    test_clock::freeze();
    let ws = make_workspace(&c);
    let loaded = create_tag(
        &c,
        NewTag {
            workspace_id: ws,
            name: "urgent".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    test_clock::tick(); // an accidental write would now be visible

    let saved = update_tag(
        &c,
        Tag {
            archived: true,
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_ne!(saved.updated_at, loaded.updated_at);
}

#[test]
fn archiving_a_deleted_tag_is_refused_and_changes_nothing() {
    let c = mem();
    let ws = make_workspace(&c);
    let tag = deleted_tag(&c, &ws);
    let before = tag_row(&c, &tag.id);

    let err = archive_tag(&c, &tag.id).unwrap_err();

    assert!(err.contains("not found"), "{err}");
    let archived: i64 = c
        .query_row("SELECT archived FROM tags WHERE id = ?1", [&tag.id], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(archived, 0, "the tombstone must not be mutated silently");
    assert_eq!(tag_row(&c, &tag.id), before);
}

#[test]
fn a_task_tag_id_is_derived_from_its_pair() {
    let c = mem();
    let ws = make_workspace(&c);
    let tag = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "billable".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    let task = make_task(&c, &ws);

    update_task(
        &c,
        Task {
            tag_ids: vec![tag.id.clone()],
            ..task.clone()
        },
        task.clone(),
    )
    .unwrap();

    let id: String = c
        .query_row(
            "SELECT id FROM task_tags WHERE task_id = ?1",
            [&task.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(id, format!("{}:{}", task.id, tag.id));
}

#[test]
fn the_same_pair_written_twice_is_one_row() {
    // Two devices tagging the same task with the same tag must converge, which
    // is the entire reason the id is derived rather than random. Driven through
    // `update_task` on purpose: a hand-written INSERT ... ON CONFLICT here would
    // test SQLite's conflict handling and none of our code.
    let c = mem();
    let ws = make_workspace(&c);
    let tag = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "billable".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    let task = make_task(&c, &ws);

    let once = update_task(
        &c,
        Task {
            tag_ids: vec![tag.id.clone()],
            ..task.clone()
        },
        task.clone(),
    )
    .unwrap();
    // The second save's baseline genuinely lacks the tag — as two devices
    // tagging the same task offline, each starting from the untagged
    // snapshot, would each submit — so this really is a second write of the
    // same pair, not a no-op the diff skips before `replace_task_tags` ever
    // runs.
    update_task(
        &c,
        Task {
            tag_ids: vec![tag.id.clone()],
            ..once.clone()
        },
        task.clone(),
    )
    .unwrap();

    let rows: i64 = c
        .query_row("SELECT count(*) FROM task_tags", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        rows, 1,
        "the second write of the same pair must not add a row"
    );
    let id: String = c
        .query_row(
            "SELECT id FROM task_tags WHERE task_id = ?1",
            [&task.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        id,
        format!("{}:{}", task.id, tag.id),
        "and it is still the derived id"
    );
}

#[test]
fn re_saving_a_task_leaves_its_tag_rows_alone() {
    let c = mem();
    let ws = make_workspace(&c);
    let a = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "a".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    let b = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "b".into(),
            color: "#222222".into(),
        },
    )
    .unwrap();
    let task = make_task(&c, &ws);
    let tagged = update_task(
        &c,
        Task {
            tag_ids: vec![a.id.clone()],
            ..task.clone()
        },
        task.clone(),
    )
    .unwrap();

    // A row-count probe, because the id is *derived*: a
    // delete-and-reinsert produces the identical id, so comparing ids before and
    // after proves nothing and the wholesale rewrite would pass. `rowid` is no
    // better — deleting the only row empties the table and the reinsert gets
    // rowid 1 again. `Connection::total_changes` counts every INSERT, UPDATE and
    // DELETE on the connection, so it can see the extra statements a rewrite adds.
    //
    // The save below genuinely changes the tag list (adds `b` to `a`), so it
    // must reach `replace_task_tags` — a same-list save, which `update_task`'s
    // diff skips entirely before ever calling it, would prove nothing
    // here. Reverting `replace_task_tags` to delete-everything-then-reinsert
    // would touch `a`'s untouched row too and inflate this count.
    let before = c.total_changes();
    update_task(
        &c,
        Task {
            tag_ids: vec![a.id.clone(), b.id.clone()],
            ..tagged.clone()
        },
        tagged,
    )
    .unwrap();

    assert_eq!(
        c.total_changes() - before,
        2,
        "only the task's updated_at and the new tag row may be written; the \
         untouched `a` row must not be deleted and reinserted"
    );
    let rows: Vec<String> = c
        .prepare("SELECT id FROM task_tags WHERE task_id = ?1 ORDER BY tag_id")
        .unwrap()
        .query_map([&task.id], |r| r.get::<_, String>(0))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    let mut expected = vec![
        format!("{}:{}", task.id, a.id),
        format!("{}:{}", task.id, b.id),
    ];
    expected.sort();
    assert_eq!(rows, expected, "both rows present, `a`'s untouched");
}

#[test]
fn removing_one_tag_leaves_the_others() {
    let c = mem();
    let ws = make_workspace(&c);
    let a = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "a".into(),
            color: "#111111".into(),
        },
    )
    .unwrap();
    let b = create_tag(
        &c,
        NewTag {
            workspace_id: ws.clone(),
            name: "b".into(),
            color: "#222222".into(),
        },
    )
    .unwrap();
    let task = make_task(&c, &ws);
    let both = update_task(
        &c,
        Task {
            tag_ids: vec![a.id.clone(), b.id.clone()],
            ..task.clone()
        },
        task,
    )
    .unwrap();

    let one = update_task(
        &c,
        Task {
            tag_ids: vec![b.id.clone()],
            ..both.clone()
        },
        both,
    )
    .unwrap();

    assert_eq!(one.tag_ids, vec![b.id]);
}

#[test]
fn a_task_link_id_is_derived_from_task_and_source() {
    let c = mem();
    let ws = make_workspace(&c);
    let task = make_task(&c, &ws);

    link_task(
        &c,
        &task.id,
        NewTaskLink {
            source: "github".into(),
            external_id: "2343".into(),
            identifier: "#2343".into(),
            url: "https://example.invalid/2343".into(),
        },
    )
    .unwrap();

    let id: String = c
        .query_row(
            "SELECT id FROM task_links WHERE task_id = ?1",
            [&task.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(id, format!("{}:github", task.id));
}

/// `link_task` runs in autocommit as a single statement. Deferred foreign
/// keys move the check to commit time, but autocommit's implicit COMMIT
/// still happens inside this same call, so the violation must surface
/// here, as the user-facing "not found" message.
#[test]
fn linking_a_missing_task_still_reports_task_not_found() {
    let c = mem();

    let err = link_task(
        &c,
        "nope",
        NewTaskLink {
            source: "github".into(),
            external_id: "2343".into(),
            identifier: "#2343".into(),
            url: "https://example.invalid/2343".into(),
        },
    )
    .unwrap_err();

    assert_eq!(err, "task nope not found");
}

#[test]
fn saved_views_round_trip_and_soft_delete() {
    let conn = Connection::open_in_memory().unwrap();
    init(&conn).unwrap();
    let ws = create_workspace(&conn, new_workspace_fixture()).unwrap();

    let view = create_saved_view(
        &conn,
        NewSavedView {
            workspace_id: ws.id.clone(),
            name: "August retainer".into(),
            query_json: "{\"from\":\"a\",\"to\":\"b\"}".into(),
            group_by: "client,task".into(),
            mode: "detailed".into(),
        },
    )
    .unwrap();
    assert_eq!(list_saved_views(&conn).unwrap().len(), 1);
    // the mode is what a view is opened in from outside the report, so it
    // has to survive the round trip like the query does
    assert_eq!(list_saved_views(&conn).unwrap()[0].mode, "detailed");

    let mut renamed = view.clone();
    renamed.name = "September retainer".into();
    renamed.mode = "overview".into();
    let updated = update_saved_view(&conn, renamed, view.clone()).unwrap();
    assert_eq!(updated.name, "September retainer");
    assert_eq!(updated.mode, "overview");

    delete_saved_view(&conn, &view.id).unwrap();
    assert!(list_saved_views(&conn).unwrap().is_empty());
}

#[test]
fn a_saved_view_save_leaves_untouched_fields_alone() {
    let c = mem();
    let ws = create_workspace(&c, new_workspace_fixture()).unwrap();
    let loaded = create_saved_view(
        &c,
        NewSavedView {
            workspace_id: ws.id,
            name: "August retainer".into(),
            query_json: "{\"from\":\"a\",\"to\":\"b\"}".into(),
            group_by: "client,task".into(),
            mode: "detailed".into(),
        },
    )
    .unwrap();
    c.execute(
        "UPDATE saved_views SET name = 'renamed elsewhere' WHERE id = ?1",
        [&loaded.id],
    )
    .unwrap();

    let saved = update_saved_view(
        &c,
        SavedView {
            mode: "overview".into(),
            ..loaded.clone()
        },
        loaded.clone(),
    )
    .unwrap();

    assert_eq!(saved.mode, "overview");
    assert_eq!(saved.name, "renamed elsewhere");
}

#[test]
fn an_unchanged_saved_view_save_does_not_bump_updated_at() {
    let c = mem();
    test_clock::freeze();
    let ws = create_workspace(&c, new_workspace_fixture()).unwrap();
    let loaded = create_saved_view(
        &c,
        NewSavedView {
            workspace_id: ws.id,
            name: "August retainer".into(),
            query_json: "{\"from\":\"a\",\"to\":\"b\"}".into(),
            group_by: "client,task".into(),
            mode: "detailed".into(),
        },
    )
    .unwrap();
    test_clock::tick(); // an accidental write would now be visible

    let saved = update_saved_view(&c, loaded.clone(), loaded.clone()).unwrap();

    assert_eq!(saved.updated_at, loaded.updated_at);
}

/// A database written before saved views carried a mode has the column
/// added in place, and its existing rows read back as Overview rather than
/// failing to map at all.
#[test]
fn legacy_saved_views_gain_the_mode_column() {
    let conn = Connection::open_in_memory().unwrap();
    init(&conn).unwrap();
    let ws = create_workspace(&conn, new_workspace_fixture()).unwrap();

    // reproduce the pre-mode shape: drop the column back off the table
    conn.execute_batch("ALTER TABLE saved_views DROP COLUMN mode")
        .unwrap();
    conn.execute(
        "INSERT INTO saved_views (id, workspace_id, name, query_json, group_by, sort_order, created_at, updated_at, deleted_at)
         VALUES ('legacy', ?1, 'Old view', '{}', 'client', 0, '2026-01-01', '2026-01-01', NULL)",
        [&ws.id],
    )
    .unwrap();

    ensure_saved_view_mode_column(&conn).unwrap();

    let views = list_saved_views(&conn).unwrap();
    assert_eq!(views.len(), 1);
    assert_eq!(views[0].mode, "overview");
}

#[test]
fn invoice_exports_round_trip_and_filter_by_client() {
    let c = mem();
    let ws = make_workspace(&c);
    let a = create_client(&c, sample_client(&ws)).unwrap();
    let b = create_client(&c, sample_client(&ws)).unwrap();

    let make = |client_id: &str, external_id: &str| NewInvoiceExport {
        client_id: client_id.to_string(),
        month: "2026-09".into(),
        provider: "lexware".into(),
        external_id: external_id.to_string(),
        total_cents: 123_456,
        currency: "EUR".into(),
    };

    create_invoice_export(&c, make(&a.id, "inv-a")).unwrap();
    create_invoice_export(&c, make(&b.id, "inv-b")).unwrap();

    assert_eq!(list_invoice_exports(&c, None).unwrap().len(), 2);
    let for_a = list_invoice_exports(&c, Some(&a.id)).unwrap();
    assert_eq!(for_a.len(), 1);
    assert_eq!(for_a[0].external_id, "inv-a");
    assert_eq!(for_a[0].total_cents, 123_456);
}

/// The absence of a UNIQUE(client_id, month) constraint is a deliberate
/// decision, not an oversight: a second invoice for the same client
/// and month is legitimate (a correction, a forgotten task), and the
/// guard against an accidental repeat lives in the UI confirmation, not
/// the schema. Adding such a constraint to schema.sql fails this test,
/// which points at the reasoning above.
#[test]
fn invoice_exports_allow_a_second_invoice_for_the_same_month() {
    let c = mem();
    let ws = make_workspace(&c);
    let a = create_client(&c, sample_client(&ws)).unwrap();

    let make = |external_id: &str| NewInvoiceExport {
        client_id: a.id.clone(),
        month: "2026-09".into(),
        provider: "lexware".into(),
        external_id: external_id.to_string(),
        total_cents: 1,
        currency: "EUR".into(),
    };

    create_invoice_export(&c, make("inv-1")).unwrap();
    create_invoice_export(&c, make("inv-2")).unwrap();

    let for_a = list_invoice_exports(&c, Some(&a.id)).unwrap();
    assert_eq!(for_a.len(), 2);
    let mut external_ids: Vec<&str> = for_a.iter().map(|e| e.external_id.as_str()).collect();
    external_ids.sort();
    assert_eq!(external_ids, vec!["inv-1", "inv-2"]);
}

#[test]
fn a_fresh_database_lands_at_the_latest_version() {
    let c = mem();
    assert_eq!(
        crate::migrations::current_version(&c).unwrap(),
        crate::migrations::latest_version()
    );
    assert_eq!(list_all_workspaces(&c).unwrap().len(), 0);
}

#[test]
fn opening_a_current_database_a_second_time_is_a_no_op() {
    // The common path: the file this build itself wrote, opened again. It must
    // neither re-run anything nor lose a row.
    let c = mem();
    let ws = make_workspace(&c);
    create_client(&c, sample_client(&ws)).unwrap();

    init(&c).unwrap();

    assert_eq!(
        crate::migrations::current_version(&c).unwrap(),
        crate::migrations::latest_version()
    );
    assert_eq!(list_all_clients(&c).unwrap().len(), 1, "data must survive");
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
    let ws = make_workspace(&c);
    create_client(&c, sample_client(&ws)).unwrap();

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
    assert_eq!(list_all_clients(&c).unwrap().len(), 1, "data must survive");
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
    let ws = make_workspace(&c);
    let created = create_client(&c, sample_client(&ws)).unwrap();
    c.execute(
        "UPDATE clients SET goal_min_minutes = 3600, goal_desired_minutes = 4800 WHERE id = ?1",
        [&created.id],
    )
    .unwrap();

    init(&c).unwrap();

    let listed = list_clients(&c).unwrap();
    assert_eq!(
        listed[0]
            .goals
            .iter()
            .map(|g| g.minutes)
            .collect::<Vec<_>>(),
        vec![3600, 4800],
        "migration 1 must convert the legacy columns into client_goals rows"
    );
    let (min, desired): (Option<i64>, Option<i64>) = c
        .query_row(
            "SELECT goal_min_minutes, goal_desired_minutes FROM clients WHERE id = ?1",
            [&created.id],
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

#[test]
fn moving_the_database_takes_its_wal_and_shm_along() {
    let dir = tempfile::tempdir().unwrap();
    let from = dir.path().join("a.db");
    let to = dir.path().join("b.db");
    std::fs::write(&from, b"main").unwrap();
    std::fs::write(sidecar(&from, "-wal"), b"wal").unwrap();
    std::fs::write(sidecar(&from, "-shm"), b"shm").unwrap();

    move_db_file(&from, &to).unwrap();

    assert_eq!(std::fs::read(&to).unwrap(), b"main");
    assert_eq!(std::fs::read(sidecar(&to, "-wal")).unwrap(), b"wal");
    assert_eq!(std::fs::read(sidecar(&to, "-shm")).unwrap(), b"shm");
    assert!(!from.exists());
    assert!(!sidecar(&from, "-wal").exists());
    assert!(!sidecar(&from, "-shm").exists());
}

#[test]
fn a_stale_sidecar_at_the_target_counts_as_taken() {
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join(crate::identity::DB_FILE_NAME);
    assert!(!db_target_is_taken(&target));
    std::fs::write(sidecar(&target, "-wal"), b"old").unwrap();
    assert!(db_target_is_taken(&target));
    std::fs::remove_file(sidecar(&target, "-wal")).unwrap();
    std::fs::write(sidecar(&target, "-shm"), b"old").unwrap();
    assert!(db_target_is_taken(&target));
}

#[tokio::test]
async fn relocating_moves_the_file_and_opens_it_there() {
    let (from, to) = temp_db_pair();
    {
        let c = Connection::open(&from).unwrap();
        init(&c).unwrap();
        let ws = make_workspace(&c);
        create_client(&c, sample_client(&ws)).unwrap();
    }

    let moved = relocate(&from, &to).await.unwrap();

    let clients = list_all_clients(&moved.db.reader().await.unwrap()).unwrap();
    assert_eq!(clients.len(), 1, "data must travel");
    assert!(!from.exists());
    drop(moved);
    std::fs::remove_file(&from).ok();
    std::fs::remove_file(&to).ok();
}

#[tokio::test]
async fn relocating_to_a_database_that_refuses_to_open_puts_the_file_back() {
    // `open` refuses a file it cannot migrate. If the move is not undone,
    // DbPath and the persisted setting still name the old location, so the
    // next launch creates a fresh empty database there while the real one
    // sits, forgotten, at the new path.
    let (from, to) = temp_db_pair();
    {
        let c = Connection::open(&from).unwrap();
        init(&c).unwrap();
        // a file written by a build newer than this one
        c.execute("UPDATE schema_version SET version = 9", [])
            .unwrap();
    }

    let err = relocate(&from, &to)
        .await
        .err()
        .expect("relocate must refuse");

    let from_exists = from.exists();
    let to_exists = to.exists();
    std::fs::remove_file(&from).ok();
    std::fs::remove_file(&to).ok();
    assert!(err.message.contains("schema version 9"), "{err}");
    assert!(
        !err.stuck_at_target,
        "the move back succeeded, so this is not the stuck case"
    );
    assert!(
        from_exists,
        "the data must be back where the app still expects it"
    );
    assert!(!to_exists, "nothing may be left at the new location");
}

/// The other outcome `relocate` can reach when `open` refuses the file:
/// the move back *also* fails. Driven through `after_open_refused`
/// directly, with `from` already reoccupied, rather than racing `open`'s
/// async I/O to plant a file there.
#[test]
fn after_open_refused_reports_stuck_when_the_move_back_also_fails() {
    let (from, to) = temp_db_pair();
    std::fs::write(&to, b"the real database, now stranded here").unwrap();
    std::fs::write(&from, b"something reoccupied the old path meanwhile").unwrap();

    let err = after_open_refused(&from, &to, "the file is not a database".into());

    assert!(
        err.stuck_at_target,
        "the move back could not complete either"
    );
    assert!(err.message.contains("the file is not a database"), "{err}");
    assert!(
        err.message.contains("could also not be moved back"),
        "{err}"
    );
    assert_eq!(
        std::fs::read(&to).unwrap(),
        b"the real database, now stranded here",
        "the data must stay exactly where it actually is"
    );
    assert_eq!(
        std::fs::read(&from).unwrap(),
        b"something reoccupied the old path meanwhile",
        "whatever reoccupied the old path must not be overwritten either"
    );
    std::fs::remove_file(&from).ok();
    std::fs::remove_file(&to).ok();
}

#[test]
fn a_poisoned_db_error_lock_is_reported_not_read_as_healthy() {
    let state = std::sync::Arc::new(DbError(Mutex::new(None)));
    let held = state.clone();
    // Poison the lock the way a real panic would, while a guard is alive.
    let _ = std::thread::spawn(move || {
        let _guard = held.0.lock().unwrap();
        panic!("deliberate panic to poison the lock");
    })
    .join();

    let reason = state.reason();

    let reason = reason.expect("a poisoned lock must not read as a healthy database");
    assert!(
        reason.contains("restart"),
        "the message must tell the user what to do: {reason}"
    );
}

fn temp_db_pair() -> (std::path::PathBuf, std::path::PathBuf) {
    let dir = std::env::temp_dir();
    let stamp = new_id();
    (
        dir.join(format!("relocate-from-{stamp}.db")),
        dir.join(format!("relocate-to-{stamp}.db")),
    )
}

#[tokio::test]
async fn opening_a_file_that_is_not_a_database_reports_it() {
    let path = std::env::temp_dir().join(format!("not-a-db-{}", new_id()));
    std::fs::write(&path, b"this is a text file, not a database").unwrap();

    let err = open(&path).await.err().expect("open must refuse");

    std::fs::remove_file(&path).ok();
    assert!(
        err.to_lowercase().contains("not a database"),
        "the message must say what is wrong: {err}"
    );
}
