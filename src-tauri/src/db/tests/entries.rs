//! Time entries, the running timer, and who owns it.

use super::*;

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
