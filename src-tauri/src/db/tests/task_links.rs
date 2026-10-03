//! Issue links.

use super::*;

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
