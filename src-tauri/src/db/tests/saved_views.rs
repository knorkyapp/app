//! Saved views.

use super::*;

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
