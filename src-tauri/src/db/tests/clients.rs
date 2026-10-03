//! Clients and their goal lists.

use super::*;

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
