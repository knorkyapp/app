//! Projects.

use super::*;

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
