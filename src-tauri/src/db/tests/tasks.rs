//! Tasks, their tag lists, and their order.

use super::*;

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
