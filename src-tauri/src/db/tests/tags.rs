//! Tags, and the `task_tags` rows that point at them.

use super::*;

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
