//! Two devices, end to end, against the real PowerSync service.
//!
//! The sync API runs in-process (`sync_api::test_support`), writing to the
//! compose `knorky` database; PowerSync (the compose container) replicates
//! those writes and streams them to two — for the back-fill, three — real
//! app databases, each driven by its own `SyncController` and
//! `SyncConnector`. Nothing on the sync path is mocked but Logto. A device
//! goes offline by losing its network — its loopback proxies to the API and
//! PowerSync stop forwarding — not by `disconnect()` (see `harness`).
//!
//! Needs the compose stack with PowerSync trusting this test's API, which
//! `scripts/e2e-sync.ps1` arranges, runs, and undoes. Ignored otherwise:
//! `cargo test` never touches the network. The script sets `SYNC_E2E=1`
//! and `SYNC_E2E_DATABASE_URL`; without them `--ignored` skips this test
//! with a message rather than failing on a missing stack.
//!
//! The scenarios share one account and run in order (10, 11 and 12 before 9,
//! which signs A out); each waits for what it expects with a bounded poll
//! ([`harness::WAIT`]) and, on timeout, prints every device's row counts,
//! upload queue and sync status.

#[path = "sync_two_devices/harness.rs"]
mod harness;
#[path = "sync_two_devices/rows.rs"]
mod rows;

use std::time::{Duration, Instant};

use app_lib::db;
use app_lib::sync::controller::FirstRunChoice;
use rusqlite::types::Value as SqlValue;
use rusqlite::Connection;
use serde_json::json;

use harness::{drained, eventually, Device, Stack};
use rows::text;

/// What an older copy of a row carries as `updated_at` in the back-fill
/// scenario: long before anything this run wrote.
const LONG_AGO: &str = "2020-01-01T00:00:00.000Z";

/// The ids scenario 1 creates and the later ones reuse.
struct Tree {
    workspace: String,
    client: String,
    project: String,
    task: String,
}

#[test]
#[ignore = "needs the compose stack with PowerSync trusting the test API; run scripts/e2e-sync.ps1"]
fn two_devices_end_to_end() {
    if std::env::var("SYNC_E2E").as_deref() != Ok("1") {
        eprintln!(
            "skipped: set SYNC_E2E=1 (scripts/e2e-sync.ps1 does) to run against the compose stack"
        );
        return;
    }
    let database_url = std::env::var("SYNC_E2E_DATABASE_URL").expect(
        "SYNC_E2E_DATABASE_URL: the compose stack's application database, as scripts/e2e-sync.ps1 sets it",
    );

    // A runtime of our own, shut down before the databases' directories are
    // removed: only then are the files released (`Device::shut_down`).
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
        .expect("a tokio runtime");
    let dirs = runtime.block_on(scenarios(database_url));
    runtime.shutdown_timeout(Duration::from_secs(10));
    for dir in dirs {
        let path = dir.path().to_path_buf();
        dir.close()
            .unwrap_or_else(|e| panic!("removing the test database at {}: {e}", path.display()));
        assert!(!path.exists(), "{} was left behind", path.display());
    }
}

/// Runs every scenario in order and returns the devices' directories, for
/// the caller to remove once the runtime is gone.
async fn scenarios(database_url: String) -> Vec<tempfile::TempDir> {
    let stack = Stack::start(database_url).await;
    println!("account: {}", stack.sub);
    let a = Device::open(&stack, "A").await;
    let b = Device::open(&stack, "B").await;
    a.enable(FirstRunChoice::Connect).await;
    b.enable(FirstRunChoice::Connect).await;

    let mut timings: Vec<(&str, Duration)> = Vec::new();
    let mut run = Instant::now();

    let tree = scenario_1_rows_reach_the_other_device(&a, &b).await;
    timings.push(("1 rows reach the other device", lap(&mut run)));
    scenario_2_one_running_timer(&a, &b, &tree).await;
    timings.push(("2 one running timer", lap(&mut run)));
    scenario_3_different_columns_merge(&a, &b, &tree).await;
    timings.push(("3 different columns merge", lap(&mut run)));
    scenario_4_same_column_later_upload_wins(&a, &b, &tree).await;
    timings.push(("4 same column: later upload wins", lap(&mut run)));
    scenario_5_shared_issue_and_a_rejection(&a, &b, &tree).await;
    timings.push(("5 shared issue; a rejection", lap(&mut run)));
    scenario_6_child_under_a_deleted_parent(&a, &b, &tree).await;
    timings.push(("6 child under a deleted parent", lap(&mut run)));
    let c_dir = scenario_7_backfill_never_overwrites_newer(&stack, &a, &b, &tree).await;
    timings.push(("7 back-fill never overwrites newer", lap(&mut run)));
    scenario_8_wipe_refused_while_syncing(&a, &b).await;
    timings.push(("8 wipe refused while syncing", lap(&mut run)));
    // 10, 11 and 12 before 9: 9 signs A out.
    scenario_10_queued_while_halted_uploads_on_restart(&a, &b, &tree).await;
    timings.push(("10 queued while halted, sent on restart", lap(&mut run)));
    scenario_11_sync_works_after_a_resync(&a, &b, &tree).await;
    timings.push(("11 sync works after a resync", lap(&mut run)));
    scenario_12_a_refused_parent_takes_its_subtree(&a, &b, &tree).await;
    timings.push(("12 a refused parent takes its subtree", lap(&mut run)));
    scenario_9_signed_out_reaches_nothing(&a, &b, &tree).await;
    timings.push(("9 signed out: nothing reaches the server", lap(&mut run)));

    println!("all twelve scenarios passed:");
    for (name, took) in timings {
        println!("  {name:<42} {:>6.2} s", took.as_secs_f64());
    }
    vec![a.shut_down().await, b.shut_down().await, c_dir]
}

fn lap(started: &mut Instant) -> Duration {
    let took = started.elapsed();
    *started = Instant::now();
    took
}

// ---- the scenarios ----

/// Scenario 1: A creates a workspace, client, project and task → all appear on B.
async fn scenario_1_rows_reach_the_other_device(a: &Device, b: &Device) -> Tree {
    let tree = a
        .write(|c| {
            let workspace = rows::insert(
                c,
                "workspaces",
                &[("name", text("E2E")), ("color", text("#111111"))],
            )?;
            let client = rows::insert(
                c,
                "clients",
                &[
                    ("workspace_id", text(&workspace)),
                    ("name", text("Client")),
                    ("color", text("#222222")),
                ],
            )?;
            let project = rows::insert(
                c,
                "projects",
                &[
                    ("workspace_id", text(&workspace)),
                    ("client_id", text(&client)),
                    ("name", text("Project")),
                    ("color", text("#333333")),
                ],
            )?;
            let task = rows::insert(
                c,
                "tasks",
                &[
                    ("project_id", text(&project)),
                    ("title", text("First task")),
                ],
            )?;
            Ok(Tree {
                workspace,
                client,
                project,
                task,
            })
        })
        .await;

    let rows = [
        ("workspaces", &tree.workspace),
        ("clients", &tree.client),
        ("projects", &tree.project),
        ("tasks", &tree.task),
    ];
    eventually(
        "B to receive A's workspace, client, project and task",
        &[a, b],
        || async {
            for (table, id) in rows {
                if b.cell(table, id, "id").await?.is_none() {
                    return Ok(false);
                }
            }
            Ok(true)
        },
    )
    .await;
    assert_eq!(
        b.cell("tasks", &tree.task, "title").await.unwrap(),
        Some(Some("First task".into())),
        "B holds A's task as A wrote it"
    );
    tree
}

/// Scenario 2: A starts a timer → B sees it running, owned by A; A stops it
/// → B sees it stopped with A's duration. (Who may claim or bank a running
/// entry is the app's rule, tested with the data layer in `src/storage/sql/`.)
async fn scenario_2_one_running_timer(a: &Device, b: &Device, tree: &Tree) {
    let entry = a
        .write(|c| {
            let now = rows::now();
            rows::insert(
                c,
                "time_entries",
                &[
                    ("task_id", text(&tree.task)),
                    ("start_time", text(&now)),
                    ("owner_device_id", text(&a.id)),
                    ("heartbeat_at", text(&now)),
                ],
            )
        })
        .await;
    // One beat: the owner banks what it has counted so far.
    a.write(|c| {
        rows::update(
            c,
            "time_entries",
            &entry,
            &[
                ("duration_ms", SqlValue::Integer(1_500)),
                ("heartbeat_at", text(&rows::now())),
            ],
        )
    })
    .await;

    eventually(
        "B to see A's timer running, owned by A, with A's banked beat",
        &[a, b],
        || async {
            Ok(
                b.cell("time_entries", &entry, "end_time").await? == Some(None)
                    && b.cell("time_entries", &entry, "owner_device_id").await?
                        == Some(Some(a.id.clone()))
                    && b.cell("time_entries", &entry, "duration_ms").await?
                        == Some(Some("1500".into())),
            )
        },
    )
    .await;

    a.write(|c| {
        rows::update(
            c,
            "time_entries",
            &entry,
            &[
                ("end_time", text(&rows::now())),
                ("duration_ms", SqlValue::Integer(4_321)),
                ("owner_device_id", SqlValue::Null),
                ("heartbeat_at", SqlValue::Null),
            ],
        )
    })
    .await;
    eventually(
        "B to see A's timer stopped with A's duration",
        &[a, b],
        || async {
            Ok(b.cell("time_entries", &entry, "end_time")
                .await?
                .is_some_and(|end| end.is_some())
                && b.cell("time_entries", &entry, "duration_ms").await?
                    == Some(Some("4321".into()))
                && b.cell("time_entries", &entry, "owner_device_id").await? == Some(None))
        },
    )
    .await;
}

/// Scenario 3: A edits a task's title while B, offline, edits its notes → after B
/// reconnects both changes are on both devices.
async fn scenario_3_different_columns_merge(a: &Device, b: &Device, tree: &Tree) {
    b.go_offline();
    edit_task(a, &tree.task, "title", "Title from A").await;
    edit_task(b, &tree.task, "notes", "Notes from B").await;
    drained(a, &[a, b]).await;
    b.go_online();

    eventually(
        "A's title and B's notes on both devices",
        &[a, b],
        || async {
            for device in [a, b] {
                if device.cell("tasks", &tree.task, "title").await?
                    != Some(Some("Title from A".into()))
                    || device.cell("tasks", &tree.task, "notes").await?
                        != Some(Some("Notes from B".into()))
                {
                    return Ok(false);
                }
            }
            Ok(true)
        },
    )
    .await;
}

/// Scenario 4: Both edit the same column while apart → the later upload wins on both
/// devices, and the row's history shows the earlier value as `previous`.
async fn scenario_4_same_column_later_upload_wins(a: &Device, b: &Device, tree: &Tree) {
    a.go_offline();
    b.go_offline();
    edit_task(a, &tree.task, "title", "Same column from A").await;
    edit_task(b, &tree.task, "title", "Same column from B").await;

    // A uploads first, B second: B's is the later upload.
    a.go_online();
    drained(a, &[a, b]).await;
    b.go_online();
    drained(b, &[a, b]).await;

    eventually(
        "B's title, the later upload, on both devices",
        &[a, b],
        || async {
            for device in [a, b] {
                if device.cell("tasks", &tree.task, "title").await?
                    != Some(Some("Same column from B".into()))
                {
                    return Ok(false);
                }
            }
            Ok(true)
        },
    )
    .await;

    let history = a.history("tasks", &tree.task).await;
    let latest_title = history
        .iter()
        .find(|change| change.changed.get("title").is_some())
        .unwrap_or_else(|| panic!("no title change in the task's history: {history:#?}"));
    assert_eq!(
        latest_title.device_id, b.id,
        "the newest title change is B's: {latest_title:#?}"
    );
    assert_eq!(
        latest_title.changed["title"],
        json!("Same column from B"),
        "{latest_title:#?}"
    );
    assert_eq!(
        latest_title.previous.as_ref().and_then(|p| p.get("title")),
        Some(&json!("Same column from A")),
        "the earlier upload's value is kept as `previous`: {latest_title:#?}"
    );
}

/// Scenario 5: while A is offline, B links an issue to one task and A links the
/// same issue to another → both links are kept, and both devices end up with
/// both tasks linked to the issue. Then A uploads a row the server refuses
/// (`409`: B already gave the task the same tag, and a task holds a tag once)
/// → A records one rejection, A's queue drains, A holds B's row, and A still
/// receives B's next change.
async fn scenario_5_shared_issue_and_a_rejection(a: &Device, b: &Device, tree: &Tree) {
    let (other_task, tag): (String, String) = a
        .write(|c| {
            let task = rows::insert(
                c,
                "tasks",
                &[
                    ("project_id", text(&tree.project)),
                    ("title", text("Second task")),
                ],
            )?;
            let tag = rows::insert(
                c,
                "tags",
                &[
                    ("workspace_id", text(&tree.workspace)),
                    ("name", text("Urgent")),
                    ("color", text("#ff0000")),
                ],
            )?;
            Ok((task, tag))
        })
        .await;
    eventually("B to receive A's second task and tag", &[a, b], || async {
        Ok(b.cell("tasks", &other_task, "id").await?.is_some()
            && b.cell("tags", &tag, "id").await?.is_some())
    })
    .await;

    // One issue, two tasks, linked on two devices that have not heard of
    // each other's link.
    a.go_offline();
    b.write(|c| link_issue(c, &tree.task)).await;
    drained(b, &[a, b]).await;
    a.write(|c| link_issue(c, &other_task)).await;
    let rejections_before = a.rejections().await.unwrap();
    a.go_online();

    drained(a, &[a, b]).await;
    let mut both = vec![tree.task.clone(), other_task.clone()];
    both.sort_unstable();
    eventually(
        "both devices to hold both tasks' links to the issue",
        &[a, b],
        || async {
            for device in [a, b] {
                if linked_tasks(device, "e2e-issue-1").await? != both {
                    return Ok(false);
                }
            }
            Ok(true)
        },
    )
    .await;
    assert_eq!(
        a.rejections().await.unwrap(),
        rejections_before,
        "a second task linked to the issue is not refused"
    );

    // The same tag on the same task, given on both devices while apart.
    a.go_offline();
    let theirs = b.write(|c| tag_task(c, &tree.task, &tag)).await;
    drained(b, &[a, b]).await;
    // A has not heard of B's row, so its own unique index lets this through.
    a.write(|c| tag_task(c, &tree.task, &tag)).await;
    a.go_online();

    drained(a, &[a, b]).await;
    assert_eq!(
        a.rejections().await.unwrap(),
        rejections_before + 1,
        "A recorded exactly one rejection"
    );
    let (table, code): (String, i64) = a
        .read(|c| {
            c.query_row(
                "SELECT table_name, code FROM sync_rejections ORDER BY id DESC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|e| e.to_string())
        })
        .await
        .unwrap();
    assert_eq!(
        (table.as_str(), code),
        ("task_tags", 409),
        "the refused tag, as a 409"
    );

    eventually(
        "A to hold B's tag row, not its own refused one",
        &[a, b],
        || async { Ok(tag_rows(a, &tree.task, &tag).await? == vec![theirs.clone()]) },
    )
    .await;

    edit_task(b, &tree.task, "title", "B's next change").await;
    eventually(
        "A to receive B's next change after the rejection",
        &[a, b],
        || async {
            Ok(a.cell("tasks", &tree.task, "title").await? == Some(Some("B's next change".into())))
        },
    )
    .await;
}

/// Scenario 6: B deletes a client while A, offline, adds a task under one of its
/// projects → after A reconnects, that task is deleted on both devices.
async fn scenario_6_child_under_a_deleted_parent(a: &Device, b: &Device, tree: &Tree) {
    let (client, project): (String, String) = a
        .write(|c| {
            let client = rows::insert(
                c,
                "clients",
                &[
                    ("workspace_id", text(&tree.workspace)),
                    ("name", text("Doomed client")),
                    ("color", text("#444444")),
                ],
            )?;
            let project = rows::insert(
                c,
                "projects",
                &[
                    ("workspace_id", text(&tree.workspace)),
                    ("client_id", text(&client)),
                    ("name", text("Doomed project")),
                    ("color", text("#555555")),
                ],
            )?;
            Ok((client, project))
        })
        .await;
    eventually("B to receive the client and project", &[a, b], || async {
        Ok(b.cell("projects", &project, "id").await?.is_some())
    })
    .await;

    a.go_offline();
    // What deleting a client leaves: it and its project tombstoned.
    b.write(|c| {
        let gone = [("deleted_at", text(&rows::now()))];
        rows::update(c, "projects", &project, &gone)?;
        rows::update(c, "clients", &client, &gone)
    })
    .await;
    drained(b, &[a, b]).await;
    let orphan = a
        .write(|c| {
            rows::insert(
                c,
                "tasks",
                &[
                    ("project_id", text(&project)),
                    ("title", text("Added offline")),
                ],
            )
        })
        .await;
    a.go_online();

    eventually(
        "the task added offline to be deleted on both devices",
        &[a, b],
        || async {
            for device in [a, b] {
                match device.cell("tasks", &orphan, "deleted_at").await? {
                    Some(Some(_)) => {}
                    _ => return Ok(false),
                }
            }
            Ok(true)
        },
    )
    .await;
    for device in [a, b] {
        assert!(
            matches!(
                device.cell("clients", &client, "deleted_at").await.unwrap(),
                Some(Some(_))
            ),
            "{}: the client stays deleted",
            device.name
        );
        assert!(
            matches!(
                device
                    .cell("projects", &project, "deleted_at")
                    .await
                    .unwrap(),
                Some(Some(_))
            ),
            "{}: its project is deleted with it",
            device.name
        );
    }
}

/// Scenario 7: A third database with rows of its own — and an older copy of rows the
/// account already has — turns sync on with `UploadLocal` → A and B receive
/// its rows; its older values overwrite nothing.
async fn scenario_7_backfill_never_overwrites_newer(
    stack: &Stack,
    a: &Device,
    b: &Device,
    tree: &Tree,
) -> tempfile::TempDir {
    let c = Device::open(stack, "C").await;

    // The older copy: the same ids as A's rows, stale values, written long ago.
    let stale = [
        ("workspaces", &tree.workspace, "name"),
        ("clients", &tree.client, "name"),
        ("projects", &tree.project, "name"),
        ("tasks", &tree.task, "title"),
    ];
    for (table, id, column) in stale {
        let row = a.read(|conn| read_row(conn, table, id)).await.unwrap();
        c.write(|conn| {
            insert_row(
                conn,
                table,
                &row,
                &[(column, "Stale copy from C"), ("updated_at", LONG_AGO)],
            )
        })
        .await;
    }
    let (own_workspace, own_task): (String, String) = c
        .write(|conn| {
            let workspace = rows::insert(
                conn,
                "workspaces",
                &[("name", text("C's own")), ("color", text("#666666"))],
            )?;
            let project = rows::insert(
                conn,
                "projects",
                &[
                    ("workspace_id", text(&workspace)),
                    ("name", text("C's project")),
                    ("color", text("#777777")),
                ],
            )?;
            let task = rows::insert(
                conn,
                "tasks",
                &[("project_id", text(&project)), ("title", text("C's task"))],
            )?;
            Ok((workspace, task))
        })
        .await;
    // What the account holds for each row C has an older copy of.
    let mut newer = Vec::with_capacity(stale.len());
    for (table, id, column) in stale {
        newer.push((table, id, column, a.cell(table, id, column).await.unwrap()));
    }

    c.enable(FirstRunChoice::UploadLocal).await;
    drained(&c, &[a, b, &c]).await;

    eventually("A and B to receive C's own rows", &[a, b, &c], || async {
        for device in [a, b] {
            if device
                .cell("workspaces", &own_workspace, "id")
                .await?
                .is_none()
                || device.cell("tasks", &own_task, "title").await? != Some(Some("C's task".into()))
            {
                return Ok(false);
            }
        }
        Ok(true)
    })
    .await;
    // C's older copy was refused by the rules, not by a rejection: nothing is
    // recorded, and C ends up with the newer values too.
    eventually(
        "C to hold the account's newer values instead of its stale copy",
        &[a, b, &c],
        || async {
            for (table, id, column, value) in &newer {
                if c.cell(table, id, column).await? != *value {
                    return Ok(false);
                }
            }
            Ok(true)
        },
    )
    .await;
    assert_eq!(
        c.rejections().await.unwrap(),
        0,
        "an older back-fill is ignored, not rejected"
    );
    for device in [a, b] {
        for (table, id, column, value) in &newer {
            assert_eq!(
                device.cell(table, id, column).await.unwrap(),
                *value,
                "{}: {table}.{column} was overwritten by C's older copy",
                device.name
            );
        }
    }
    c.shut_down().await
}

/// Scenario 8: `wipe_all_data` on A while sync is on → refused; nothing is deleted on
/// A, on B, or on the server.
async fn scenario_8_wipe_refused_while_syncing(a: &Device, b: &Device) {
    drained(a, &[a, b]).await;
    drained(b, &[a, b]).await;
    let a_before = a.table_counts().await.unwrap();
    let b_before = b.table_counts().await.unwrap();
    let server_before = a.server_status().await;
    assert!(
        server_before.has_data && server_before.rows > 0,
        "the account holds data: {server_before:?}"
    );

    let wiped = a.db.write(db::wipe_all_data).await;
    assert!(
        wiped.as_ref().is_err_and(|e| e.starts_with("SYNC_ACTIVE")),
        "the wipe is refused while triggers exist: {wiped:?}"
    );

    // Nothing queued means nothing can reach the server or B.
    assert_eq!(
        a.pending().await.unwrap(),
        0,
        "the refused wipe queued nothing"
    );
    assert_eq!(
        a.table_counts().await.unwrap(),
        a_before,
        "nothing deleted on A"
    );
    assert_eq!(
        b.table_counts().await.unwrap(),
        b_before,
        "nothing deleted on B"
    );
    assert_eq!(
        a.server_status().await,
        server_before,
        "nothing deleted on the server"
    );
}

/// Scenario 9: A signs out (`SyncController::disable`, the real path) → a
/// change B makes afterwards does not reach A, and A sends nothing more to
/// the API or PowerSync, not even past the SDK's retry delay.
async fn scenario_9_signed_out_reaches_nothing(a: &Device, b: &Device, tree: &Tree) {
    /// Longer than the SDK's retry delay (5 s), several times over.
    const QUIET_FOR: Duration = Duration::from_secs(15);

    drained(a, &[a, b]).await;
    a.sign_out().await;
    let sent_at_sign_out = a.bytes_sent();

    edit_task(b, &tree.task, "title", "After A signed out").await;
    drained(b, &[a, b]).await;
    // A bounded wait for something that must not happen.
    tokio::time::sleep(QUIET_FOR).await;

    assert_ne!(
        a.cell("tasks", &tree.task, "title").await.unwrap(),
        Some(Some("After A signed out".into())),
        "A received a change after signing out"
    );
    assert_eq!(
        a.bytes_sent(),
        sent_at_sign_out,
        "A talked to the API or PowerSync after signing out"
    );
}

/// Scenario 10: A's SDK is halted (`AppDb::disconnect`), A queues a change,
/// and sync starts again (`SyncController::resume`) → the change reaches B
/// without another local write. The SDK uploads what is queued as it
/// connects; the controller's unit test proves that on its own, with no
/// download stream open.
async fn scenario_10_queued_while_halted_uploads_on_restart(a: &Device, b: &Device, tree: &Tree) {
    /// Past the SDK's retry delay (5 s): a halted SDK must not wake up.
    const HALTED_FOR: Duration = Duration::from_secs(7);

    a.halt_sdk().await;
    edit_task(a, &tree.task, "notes", "Queued while halted").await;
    tokio::time::sleep(HALTED_FOR).await;
    assert_eq!(
        a.pending().await.unwrap(),
        1,
        "the halted SDK did not upload it by itself"
    );

    a.resume().await;
    eventually(
        "A's change queued while halted to reach B",
        &[a, b],
        || async {
            Ok(b.cell("tasks", &tree.task, "notes").await?
                == Some(Some("Queued while halted".into())))
        },
    )
    .await;
}

/// Scenario 11: A resyncs from the server (`SyncController::reset`: the
/// real halt, forget, start) → B's next change reaches A, and A's own later
/// edit reaches B: the start after the halt connects a new connector.
async fn scenario_11_sync_works_after_a_resync(a: &Device, b: &Device, tree: &Tree) {
    drained(a, &[a, b]).await;
    a.reset().await;

    edit_task(b, &tree.task, "title", "B after A's resync").await;
    eventually(
        "B's change to reach A after A's resync",
        &[a, b],
        || async {
            Ok(a.cell("tasks", &tree.task, "title").await?
                == Some(Some("B after A's resync".into())))
        },
    )
    .await;

    edit_task(a, &tree.task, "notes", "A after its resync").await;
    eventually("A's edit after its resync to reach B", &[a, b], || async {
        Ok(b.cell("tasks", &tree.task, "notes").await? == Some(Some("A after its resync".into())))
    })
    .await;
}

/// Scenario 12: A creates a client, a project under it and a task under
/// that, and the server refuses the client (a NUL in its name) → A records
/// three rejections — the client's own, and "its parent is missing" for the
/// project and the task — and B never receives any of the three, so no
/// orphan reaches it to fail its foreign-key check.
async fn scenario_12_a_refused_parent_takes_its_subtree(a: &Device, b: &Device, tree: &Tree) {
    drained(a, &[a, b]).await;
    let rejections_before = a.rejections().await.unwrap();
    let (client, project, task) = a
        .write(|c| {
            let client = rows::insert(
                c,
                "clients",
                &[
                    ("workspace_id", text(&tree.workspace)),
                    ("name", text("Refused\u{0}client")),
                    ("color", text("#666666")),
                ],
            )?;
            let project = rows::insert(
                c,
                "projects",
                &[
                    ("workspace_id", text(&tree.workspace)),
                    ("client_id", text(&client)),
                    ("name", text("Under the refused client")),
                    ("color", text("#777777")),
                ],
            )?;
            let task = rows::insert(
                c,
                "tasks",
                &[
                    ("project_id", text(&project)),
                    ("title", text("Under that")),
                ],
            )?;
            Ok((client, project, task))
        })
        .await;

    drained(a, &[a, b]).await;
    let refused: Vec<(String, String, i64)> = a
        .read(move |c| {
            let mut stmt = c
                .prepare(
                    "SELECT table_name, row_id, code FROM sync_rejections ORDER BY id DESC LIMIT 3",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
        })
        .await
        .unwrap();
    assert_eq!(
        a.rejections().await.unwrap(),
        rejections_before + 3,
        "A recorded three rejections"
    );
    let mut refused = refused;
    refused.sort();
    assert_eq!(
        refused,
        vec![
            ("clients".to_string(), client.clone(), 400),
            ("projects".to_string(), project.clone(), 409),
            ("tasks".to_string(), task.clone(), 409),
        ]
    );

    // Something after them that B does receive: by then it has everything
    // A's refused rows could have brought.
    edit_task(a, &tree.task, "notes", "After the refused subtree").await;
    eventually("A's next change to reach B", &[a, b], || async {
        Ok(b.cell("tasks", &tree.task, "notes").await?
            == Some(Some("After the refused subtree".into())))
    })
    .await;
    for (table, id) in [
        ("clients", &client),
        ("projects", &project),
        ("tasks", &task),
    ] {
        assert_eq!(
            b.cell(table, id, "id").await.unwrap(),
            None,
            "B never sees the refused {table}"
        );
    }
    eventually("the refused rows to leave A too", &[a, b], || async {
        for (table, id) in [
            ("clients", &client),
            ("projects", &project),
            ("tasks", &task),
        ] {
            if a.cell(table, id, "id").await?.is_some() {
                return Ok(false);
            }
        }
        Ok(true)
    })
    .await;
}

// ---- helpers ----

/// Saves an edit to one column of a task, the way the app's partial saves
/// do: only that column and `updated_at` are written.
async fn edit_task(device: &Device, id: &str, column: &str, value: &str) {
    device
        .write(|c| rows::update(c, "tasks", id, &[(column, text(value))]))
        .await;
}

/// Links `task` to the Linear issue every device in scenario 5 links to.
/// The id is derived from the task, the source and the issue, as the app
/// derives it.
fn link_issue(conn: &Connection, task: &str) -> Result<(), String> {
    rows::insert_with_id(
        conn,
        "task_links",
        &format!("{task}:linear:e2e-issue-1"),
        &[
            ("task_id", text(task)),
            ("source", text("linear")),
            ("external_id", text("e2e-issue-1")),
            ("identifier", text("E2E-1")),
            ("url", text("https://linear.app/e2e/issue/E2E-1")),
            ("linked_at", text(&rows::now())),
        ],
    )
}

/// The tasks linked to a Linear issue on `device`, sorted.
async fn linked_tasks(device: &Device, external_id: &str) -> Result<Vec<String>, String> {
    sorted_ids(
        device,
        "SELECT task_id FROM task_links WHERE source = 'linear' AND external_id = ?1
         ORDER BY task_id",
        &[external_id],
    )
    .await
}

/// Gives `task` the tag `tag`, as the app does; returns the row's id.
fn tag_task(conn: &Connection, task: &str, tag: &str) -> Result<String, String> {
    rows::insert(
        conn,
        "task_tags",
        &[("task_id", text(task)), ("tag_id", text(tag))],
    )
}

/// The ids of the rows on `device` giving `task` the tag `tag`.
async fn tag_rows(device: &Device, task: &str, tag: &str) -> Result<Vec<String>, String> {
    sorted_ids(
        device,
        "SELECT id FROM task_tags WHERE task_id = ?1 AND tag_id = ?2 ORDER BY id",
        &[task, tag],
    )
    .await
}

/// The first column of every row `sql` finds on `device` with `params`.
async fn sorted_ids(device: &Device, sql: &str, params: &[&str]) -> Result<Vec<String>, String> {
    device
        .read(|c| {
            let mut stmt = c.prepare(sql).map_err(|e| e.to_string())?;
            let ids = stmt
                .query_map(rusqlite::params_from_iter(params), |r| {
                    r.get::<_, String>(0)
                })
                .map_err(|e| e.to_string())?;
            ids.collect::<Result<_, _>>().map_err(|e| e.to_string())
        })
        .await
}

/// Every column of one row, by name.
fn read_row(conn: &Connection, table: &str, id: &str) -> Result<Vec<(String, SqlValue)>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT * FROM {table} WHERE id = ?1"))
        .map_err(|e| e.to_string())?;
    let names: Vec<String> = stmt
        .column_names()
        .into_iter()
        .map(str::to_string)
        .collect();
    stmt.query_row([id], |r| {
        names
            .iter()
            .enumerate()
            .map(|(i, name)| Ok((name.clone(), r.get::<_, SqlValue>(i)?)))
            .collect()
    })
    .map_err(|e| e.to_string())
}

/// Inserts `row` into `table`, with `overrides` replacing some columns.
fn insert_row(
    conn: &Connection,
    table: &str,
    row: &[(String, SqlValue)],
    overrides: &[(&str, &str)],
) -> Result<(), String> {
    let values: Vec<SqlValue> = row
        .iter()
        .map(
            |(name, value)| match overrides.iter().find(|(column, _)| column == name) {
                Some((_, replacement)) => SqlValue::Text(replacement.to_string()),
                None => value.clone(),
            },
        )
        .collect();
    let columns: Vec<&str> = row.iter().map(|(name, _)| name.as_str()).collect();
    let placeholders: Vec<String> = (1..=columns.len()).map(|i| format!("?{i}")).collect();
    conn.execute(
        &format!(
            "INSERT INTO {table} ({}) VALUES ({})",
            columns.join(", "),
            placeholders.join(", ")
        ),
        rusqlite::params_from_iter(values),
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
