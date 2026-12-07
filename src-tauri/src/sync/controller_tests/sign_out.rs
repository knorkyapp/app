//! disable, reset and rebuild.

use super::*;

// ---- disable ----

#[tokio::test]
async fn disable_with_changes_waiting_is_refused_unless_forced() {
    let h = harness(false).await;
    let pending = enabled_with_pending(&h).await;

    let err = h.controller.disable(&h.db, false).await.unwrap_err();

    assert_eq!(err, DisableError::Pending(pending));
    assert_eq!(err.to_string(), format!("PENDING:{pending}"));
    assert!(h.triggers_installed().await);
    assert_eq!(h.queue_len().await, pending);
    assert!(h.rejections().await.is_empty());
}

#[tokio::test]
async fn forced_disable_keeps_every_waiting_change_as_a_rejection() {
    let h = harness(false).await;
    let pending = enabled_with_pending(&h).await;
    h.simulate_synced_state().await;
    let rows = h.synced_rows().await;

    h.controller.disable(&h.db, true).await.unwrap();

    let rejections = h.rejections().await;
    assert_eq!(rejections.len() as i64, pending);
    for r in &rejections {
        assert_eq!(r.code, 0);
        assert_eq!(r.reason, "not uploaded before signing out");
        assert_eq!(r.op, "PUT");
        assert!(r.data.is_some(), "the change's data is kept");
        assert!(r.local_row.is_some(), "the row is still there to snapshot");
    }
    assert!(!h.triggers_installed().await);
    assert_eq!(h.synced_rows().await, rows, "local rows stay");
    assert_eq!(h.queue_len().await, 0);
    assert_eq!(h.count("SELECT count(*) FROM ps_buckets").await, 0);
    assert_eq!(h.controller.latest_status().state, SyncState::Off);
}

#[tokio::test]
async fn disable_clears_a_needs_resync_marker_a_previous_rebuild_left() {
    // `disable` runs `powersync_clear` too, which is exactly what a resync
    // would have done to clear the marker — so signing back in on this
    // device must not ask for one it no longer needs.
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    h.markers.set_needs_resync(true);

    h.controller.disable(&h.db, false).await.unwrap();

    assert!(!h.markers.needs_resync());
}

#[tokio::test]
async fn disable_forgets_task_numbers_and_queues_nothing() {
    // Numbers are the account's: a device that leaves it shows none.
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    h.write(seed_numbered_rows).await;

    h.controller.disable(&h.db, true).await.unwrap();

    assert_eq!(h.count("SELECT count(*) FROM tasks").await, 1);
    assert_eq!(
        h.count("SELECT count(*) FROM tasks WHERE number IS NOT NULL")
            .await,
        0
    );
    assert_eq!(h.queue_len().await, 0);
}

#[tokio::test]
async fn disable_with_an_empty_queue_needs_no_force() {
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    h.controller.disable(&h.db, false).await.unwrap();
    assert!(!h.triggers_installed().await);
    // A write after sign-out queues nothing.
    h.write(|c| {
        workspace(c, "Offline");
    })
    .await;
    assert_eq!(h.queue_len().await, 0);
}

// ---- reset ----

#[tokio::test]
async fn reset_with_changes_waiting_is_refused_unless_forced() {
    let h = harness(false).await;
    let pending = enabled_with_pending(&h).await;
    assert_eq!(
        h.controller.reset(&h.db, false).await.unwrap_err(),
        DisableError::Pending(pending)
    );
    assert_eq!(h.queue_len().await, pending);
}

#[tokio::test]
async fn forced_reset_keeps_the_triggers_and_rows_and_forgets_the_server() {
    let h = harness(false).await;
    let pending = enabled_with_pending(&h).await;
    h.simulate_synced_state().await;
    let rows = h.synced_rows().await;

    h.controller.reset(&h.db, true).await.unwrap();

    assert!(h.triggers_installed().await);
    assert_eq!(h.synced_rows().await, rows);
    assert_eq!(h.count("SELECT count(*) FROM ps_buckets").await, 0);
    // The waiting inserts never reached the server: queued again.
    let queued = h.queued().await;
    assert_eq!(queued.len() as i64, pending);
    assert!(queued
        .iter()
        .all(|e| e["op"] == "PUT" && e["metadata"] == "backfill"));
    assert!(h.rejections().await.is_empty());
    // Still syncing: a new write is queued.
    h.write(|c| {
        workspace(c, "After reset");
    })
    .await;
    assert_eq!(h.queue_len().await, pending + 1);
}

/// `/sync/upload` refused as unavailable until `accept` is set, then
/// applied; `/sync/status` answers; everything else is unavailable.
fn uploads_once_accepted(accept: Arc<std::sync::atomic::AtomicBool>) -> MockApi {
    MockApi::start_with(move |request| match request.path.as_str() {
        "/sync/upload" if accept.load(Ordering::SeqCst) => {
            (200, crate::sync::test_support::apply_all(request))
        }
        "/sync/status" => (200, json!({ "hasData": false, "rows": 0 }).to_string()),
        _ => (503, json!({ "error": "unavailable in tests" }).to_string()),
    })
}

/// A forced resync must not strand an insert: with the queue cleared, the
/// row would stay on this device and never upload. It is queued again; an
/// edit of a row the server has is kept as not saved instead.
#[tokio::test]
async fn a_forced_reset_queues_a_waiting_insert_again_and_keeps_a_waiting_edit() {
    let accept = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let h = harness_with(uploads_once_accepted(accept.clone())).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    let (synced, inserted) = h
        .write(|c| {
            let synced = workspace(c, "On the server");
            c.execute("DELETE FROM ps_crud", []).unwrap(); // as if uploaded
            c.execute(
                "UPDATE workspaces SET name = 'Edited here' WHERE id = ?1",
                [&synced],
            )
            .unwrap();
            let inserted = workspace(c, "Only here");
            (synced, inserted)
        })
        .await;
    assert_eq!(h.queue_len().await, 2, "a PATCH and a PUT");

    accept.store(true, Ordering::SeqCst);
    h.controller.reset(&h.db, true).await.unwrap();

    let kept = h.rejections().await;
    assert_eq!(kept.len(), 1);
    assert_eq!(
        (kept[0].row_id.as_str(), kept[0].op.as_str(), kept[0].code),
        (synced.as_str(), "PATCH", 0)
    );
    assert!(
        kept[0].reason.contains("the server's copy replaces"),
        "{}",
        kept[0].reason
    );
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while h.queue_len().await > 0 && std::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(h.queue_len().await, 0, "the re-queued insert was uploaded");
    let uploaded: Vec<Value> = h
        .mock
        .uploads()
        .iter()
        .filter(|r| r.header("authorization").is_some())
        .flat_map(|r| r.body_json()["ops"].as_array().cloned().unwrap_or_default())
        .collect();
    let insert = uploaded
        .iter()
        .find(|op| op["id"] == inserted.as_str())
        .expect("the insert was sent");
    assert_eq!(
        (insert["op"].as_str(), insert["metadata"].as_str()),
        (Some("PUT"), Some("backfill"))
    );
    assert!(
        uploaded.iter().all(|op| op["id"] != synced.as_str()),
        "the edit was not sent"
    );
}

#[tokio::test]
async fn reset_when_sync_is_off_is_refused() {
    let h = harness(false).await;
    assert!(matches!(
        h.controller.reset(&h.db, true).await,
        Err(DisableError::Failed(_))
    ));
}

/// Makes the forced sign-out/reset write fail after the disconnect:
/// recording the pending changes needs `sync_rejections`.
async fn break_the_rejection_log(h: &Harness) {
    h.write(|c| c.execute_batch("DROP TABLE sync_rejections").unwrap())
        .await;
}

async fn assert_connected_again(h: &Harness) {
    let state = h.controller.inner.lock().await;
    assert!(state.connected, "reconnected after the failure");
    assert!(
        state.watcher.as_ref().is_some_and(|w| !w.is_finished()),
        "watching again"
    );
}

#[tokio::test]
async fn a_sign_out_that_fails_after_disconnecting_reconnects() {
    let h = harness(false).await;
    let pending = enabled_with_pending(&h).await;
    break_the_rejection_log(&h).await;

    let err = h.controller.disable(&h.db, true).await.unwrap_err();

    assert!(matches!(err, DisableError::Failed(_)), "{err:?}");
    assert!(h.triggers_installed().await, "rolled back");
    assert_eq!(h.queue_len().await, pending);
    assert_connected_again(&h).await;
}

#[tokio::test]
async fn a_reset_that_fails_after_disconnecting_reconnects() {
    let h = harness(false).await;
    enabled_with_pending(&h).await;
    break_the_rejection_log(&h).await;

    assert!(matches!(
        h.controller.reset(&h.db, true).await,
        Err(DisableError::Failed(_))
    ));
    assert_connected_again(&h).await;
}

// ---- rebuild ----

#[tokio::test]
async fn rebuild_while_signed_in_forgets_the_server_state() {
    let h = harness(false).await;
    let pending = enabled_with_pending(&h).await; // install + back-fill
    h.simulate_synced_state().await;

    h.controller.rebuild(&h.db, true).await.unwrap();

    assert_eq!(h.count("SELECT count(*) FROM ps_buckets").await, 0);
    assert!(h.triggers_installed().await);
    assert_eq!(h.synced_rows().await, 0);
    assert_eq!(h.queue_len().await, 0);
    // The waiting changes survive the rebuild, in the rejection list.
    let rejections = h.rejections().await;
    assert_eq!(rejections.len() as i64, pending);
    assert!(rejections
        .iter()
        .all(|r| r.code == 0 && r.reason == "discarded when rebuilding the database"));
    assert!(
        rejections.iter().all(|r| r.local_row.is_some()),
        "snapshots are taken before the rows are dropped"
    );
}

#[tokio::test]
async fn rebuild_with_changes_waiting_is_refused_unless_forced() {
    let h = harness(false).await;
    let pending = enabled_with_pending(&h).await;

    assert_eq!(
        h.controller.rebuild(&h.db, false).await.unwrap_err(),
        DisableError::Pending(pending)
    );
    assert_eq!(h.synced_rows().await, 4, "nothing dropped");
    assert_eq!(h.queue_len().await, pending);
}

#[tokio::test]
async fn rebuild_while_signed_out_is_the_plain_rebuild() {
    let h = harness(false).await;
    h.write(|c| {
        seed_rows(c);
    })
    .await;
    h.controller.rebuild(&h.db, false).await.unwrap();
    assert_eq!(h.synced_rows().await, 0);
    assert!(!h.triggers_installed().await);
}

/// PowerSync's state cannot be cleared while this trigger exists:
/// `powersync_clear` deletes from `ps_buckets`, and the trigger refuses.
async fn block_the_clear(h: &Harness) {
    h.write(|c| {
        c.execute_batch(
            "CREATE TRIGGER test_block_clear BEFORE DELETE ON ps_buckets \
             BEGIN SELECT RAISE(ABORT, 'clear blocked by the test'); END;",
        )
        .unwrap()
    })
    .await;
}

#[tokio::test]
async fn a_rebuild_that_cannot_forget_the_server_stays_off_until_a_resync() {
    let h = harness(false).await;
    enabled_with_pending(&h).await;
    h.simulate_synced_state().await;
    block_the_clear(&h).await;

    let err = h.controller.rebuild(&h.db, true).await.unwrap_err();

    // The rows are gone, but PowerSync still believes it is synced:
    // connecting now would never download them again.
    assert!(err.to_string().starts_with(NEEDS_RESYNC), "{err}");
    assert_eq!(h.synced_rows().await, 0);
    assert_eq!(h.count("SELECT count(*) FROM ps_buckets").await, 1);
    {
        let state = h.controller.inner.lock().await;
        assert!(
            !state.connected,
            "must not reconnect into a database that thinks it is synced"
        );
        assert!(state.watcher.is_none());
    }
    let status = h.controller.latest_status();
    assert_eq!(status.state, SyncState::Stuck);
    assert!(status.message.unwrap().starts_with(NEEDS_RESYNC));
    assert!(
        h.markers.needs_resync(),
        "persisted, so a relaunch stays off too"
    );

    // Whatever blocked the clear is gone; the resync is the way back.
    h.write(|c| c.execute_batch("DROP TRIGGER test_block_clear").unwrap())
        .await;
    h.controller.reset(&h.db, true).await.unwrap();

    assert_eq!(h.count("SELECT count(*) FROM ps_buckets").await, 0);
    assert!(h.triggers_installed().await);
    assert!(h.controller.inner.lock().await.connected);
    assert!(
        !h.markers.needs_resync(),
        "a successful resync clears the marker"
    );
}

/// A waiting insert whose row is gone cannot be queued again: it is kept
/// as not saved, with the data it was queued with.
#[tokio::test]
async fn a_forced_reset_keeps_a_waiting_insert_whose_row_is_gone() {
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    h.write(|c| {
        let ws = workspace(c, "Queued, then lost");
        // Gone without a queued delete, as a withdrawal or a rebuild leaves it.
        triggers::remove(c).unwrap();
        c.execute("DELETE FROM workspaces WHERE id = ?1", [&ws])
            .unwrap();
        triggers::install(c).unwrap();
    })
    .await;
    assert_eq!(h.queue_len().await, 1);

    h.controller.reset(&h.db, true).await.unwrap();

    let kept = h.rejections().await;
    assert_eq!(kept.len(), 1);
    assert_eq!(
        (kept[0].op.as_str(), kept[0].code, kept[0].reason.as_str()),
        ("PUT", 0, "not uploaded — kept here")
    );
    assert!(
        kept[0]
            .data
            .as_deref()
            .unwrap()
            .contains("Queued, then lost"),
        "the op's data is kept"
    );
    assert_eq!(h.queue_len().await, 0);
}

#[tokio::test]
async fn a_forced_reset_records_nothing_for_an_insert_deleted_here() {
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    h.write(|c| {
        let ws = workspace(c, "Briefly");
        c.execute("DELETE FROM workspaces WHERE id = ?1", [&ws])
            .unwrap();
    })
    .await;
    assert!(h.queued().await.iter().any(|e| e["op"] == "DELETE"));

    h.controller.reset(&h.db, true).await.unwrap();

    assert!(h.rejections().await.is_empty());
    assert_eq!(h.queue_len().await, 0);
}

/// Recording the copies fails after the drop: the queue is not cleared,
/// and the resync that follows records every waiting insert from it.
#[tokio::test]
async fn a_rebuild_that_cannot_record_leaves_the_resync_to_keep_the_waiting_changes() {
    let h = harness(false).await;
    let pending = enabled_with_pending(&h).await;
    h.simulate_synced_state().await;
    rejections::test_hooks::FAIL_RECORDING.with(|n| n.set(2)); // the try and its retry

    let err = h.controller.rebuild(&h.db, true).await.unwrap_err();

    assert!(err.to_string().starts_with(NEEDS_RESYNC), "{err}");
    assert!(h.rejections().await.is_empty());
    assert_eq!(h.queue_len().await, pending, "the queue still holds them");
    assert_eq!(h.synced_rows().await, 0);

    h.controller.reset(&h.db, true).await.unwrap();

    let kept = h.rejections().await;
    assert_eq!(kept.len() as i64, pending);
    assert!(kept
        .iter()
        .all(|r| r.code == 0 && r.reason == "not uploaded — kept here" && r.data.is_some()));
}

/// The clear failing must not take the kept copies with it: they are
/// written on their own, before it, rows and all.
#[tokio::test]
async fn a_rebuild_that_cannot_forget_the_server_still_keeps_the_waiting_changes() {
    let h = harness(false).await;
    let pending = enabled_with_pending(&h).await;
    h.simulate_synced_state().await;
    block_the_clear(&h).await;

    assert!(h.controller.rebuild(&h.db, true).await.is_err());

    let kept = h.rejections().await;
    assert_eq!(kept.len() as i64, pending);
    assert!(
        kept.iter().all(|r| r.code == 0 && r.local_row.is_some()),
        "with the rows as they were"
    );
    assert_eq!(
        h.queue_len().await,
        pending,
        "the queue was not cleared either"
    );
}

/// A rebuild clears PowerSync's state just as a resync does: a resync an
/// earlier failed rebuild left needed is not needed any more.
#[tokio::test]
async fn a_successful_rebuild_clears_a_needed_resync_and_connects() {
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;
    h.simulate_synced_state().await;
    h.markers.set_needs_resync(true);
    assert!(!h.resume().await.unwrap(), "held off for the resync");

    h.controller.rebuild(&h.db, false).await.unwrap();

    assert!(!h.markers.needs_resync());
    assert_eq!(h.count("SELECT count(*) FROM ps_buckets").await, 0);
    assert!(h.controller.inner.lock().await.connected);
}

#[tokio::test]
async fn after_a_relaunch_a_needed_resync_still_keeps_sync_off() {
    // What a failed rebuild leaves behind: triggers, a database PowerSync
    // believes is synced, and the persisted marker. This harness's
    // controller is fresh — the app has been relaunched.
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;
    h.simulate_synced_state().await;
    h.markers.set_needs_resync(true);

    let resumed = h.resume().await.unwrap();

    assert!(!resumed);
    assert!(!h.controller.inner.lock().await.connected);
    let status = h.controller.latest_status();
    assert_eq!(status.state, SyncState::Stuck);
    assert!(status.message.unwrap().starts_with(NEEDS_RESYNC));
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(h.mock.requests().is_empty(), "nothing connected");

    // The resync works from there, and only it clears the marker.
    h.controller.reset(&h.db, true).await.unwrap();
    assert_eq!(h.count("SELECT count(*) FROM ps_buckets").await, 0);
    assert!(h.controller.inner.lock().await.connected);
    assert!(!h.markers.needs_resync());
}

#[tokio::test]
async fn a_failed_resync_keeps_the_marker() {
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;
    h.simulate_synced_state().await;
    h.markers.set_needs_resync(true);
    h.resume().await.unwrap();
    block_the_clear(&h).await;

    assert!(h.controller.reset(&h.db, true).await.is_err());

    assert!(h.markers.needs_resync());
}
