//! A client's goal list, and how a save applies it.

use super::*;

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
