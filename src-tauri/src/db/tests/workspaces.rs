//! Workspaces.

use super::*;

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
