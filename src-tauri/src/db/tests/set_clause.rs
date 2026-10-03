//! The guards around the partial `UPDATE`.

use super::*;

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
