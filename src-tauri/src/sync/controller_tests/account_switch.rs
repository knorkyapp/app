//! Another account signing in after the previous one's session was refused
//! in the background, and what happens to the not-saved list on a first
//! sign-in.

use super::*;

/// What a background refusal leaves: sync on for user-1, with its changes
/// still queued, never signed out — and then user-2 signs in.
async fn refused_in_the_background_with_pending(h: &Harness) -> i64 {
    let pending = enabled_with_pending(h).await;
    h.simulate_synced_state().await;
    pending
}

#[tokio::test]
async fn preparing_for_another_account_stops_the_previous_accounts_sync() {
    let h = harness(true).await;
    refused_in_the_background_with_pending(&h).await;
    assert!(h.controller.inner.lock().await.connected);

    let prepared = h
        .controller
        .prepare(&h.db, h.tokens.clone(), &h.other_session())
        .await
        .unwrap();

    assert!(prepared.already_enabled);
    let status = h.controller.latest_status();
    assert_eq!(
        status.state,
        SyncState::Switched,
        "not \"off\": the choice is pending"
    );
    assert_eq!(status.message.as_deref(), Some("user-1"));
    let state = h.controller.inner.lock().await;
    assert!(
        !state.connected,
        "user-1's queue must not upload with user-2's token"
    );
    assert!(state.api.is_none());
    assert!(h.controller.shared.connection.is_cut());
}

#[tokio::test]
async fn preparing_for_the_same_account_leaves_sync_running() {
    let h = harness(true).await;
    enabled_with_pending(&h).await;

    h.prepare().await.unwrap();

    assert!(h.controller.inner.lock().await.connected);
}

#[tokio::test]
async fn discarding_for_another_account_signs_the_previous_one_out_first() {
    let h = harness(true).await;
    let pending = refused_in_the_background_with_pending(&h).await;
    h.controller
        .prepare(&h.db, h.tokens.clone(), &h.other_session())
        .await
        .unwrap();

    h.controller
        .enable(
            &h.db,
            h.tokens.clone(),
            &h.other_session(),
            FirstRunChoice::DiscardLocal,
        )
        .await
        .unwrap();

    // user-1's triggers, queue, rows and PowerSync state are gone …
    assert_eq!(h.synced_rows().await, 0);
    assert_eq!(h.queue_len().await, 0, "the wipe queued nothing");
    assert_eq!(h.count("SELECT count(*) FROM ps_buckets").await, 0);
    // … its waiting changes are in the not-saved list, rows and all …
    let kept = h.rejections().await;
    assert_eq!(kept.len() as i64, pending);
    assert!(kept
        .iter()
        .all(|r| r.code == 0 && r.reason == "not uploaded before signing out"));
    assert!(
        kept.iter().all(|r| r.local_row.is_some()),
        "snapshotted before the wipe"
    );
    // … and user-2's sync is on.
    assert!(h.triggers_installed().await);
    assert!(h.controller.inner.lock().await.connected);
    h.write(|c| {
        db::create_workspace(c, workspace("user-2's")).unwrap();
    })
    .await;
    assert_eq!(h.queue_len().await, 1);
}

#[tokio::test]
async fn discard_after_a_forced_sign_out_keeps_the_not_saved_list() {
    let h = harness(true).await;
    let pending = enabled_with_pending(&h).await;
    h.controller.disable(&h.db, true).await.unwrap();

    h.enable(FirstRunChoice::DiscardLocal).await.unwrap();

    assert_eq!(h.synced_rows().await, 0);
    let listed = h.write(|c| rejections::list(c, false).unwrap()).await;
    assert_eq!(listed.len() as i64, pending, "still listed, not dismissed");
}

#[tokio::test]
async fn upload_and_merge_dismisses_the_kept_changes_it_uploads_after_all() {
    let h = harness(false).await;
    let pending = enabled_with_pending(&h).await;
    h.controller.disable(&h.db, true).await.unwrap();
    h.write(|c| {
        // A kept delete (its row is gone) and a refusal from the server:
        // neither is uploaded by the back-fill.
        c.execute_batch(
            "INSERT INTO sync_rejections (table_name, row_id, op, code, reason, rejected_at) VALUES
               ('workspaces', 'gone', 'DELETE', 0, 'not uploaded before signing out', 't'),
               ('workspaces', (SELECT id FROM workspaces LIMIT 1), 'PATCH', 400, 'refused', 't'),
               ('workspaces', (SELECT id FROM workspaces LIMIT 1), 'PATCH', 0,
                'not uploaded before resyncing — the server''s copy replaces this change', 't');",
        )
        .unwrap();
    })
    .await;

    h.enable(FirstRunChoice::UploadLocal).await.unwrap();

    let all = h.rejections().await;
    let dismissed: Vec<_> = all.iter().filter(|r| r.dismissed_at.is_some()).collect();
    assert_eq!(dismissed.len() as i64, pending);
    assert!(dismissed.iter().all(|r| r.code == 0 && r.op == "PUT"));
    let open: Vec<(&str, i64)> = all
        .iter()
        .filter(|r| r.dismissed_at.is_none())
        .map(|r| (r.row_id.as_str(), r.code))
        .collect();
    assert_eq!(open.len(), 3, "{open:?}");
    assert!(open.contains(&("gone", 0)));
    assert_eq!(
        open.iter().filter(|(_, code)| *code == 0).count(),
        2,
        "a resync's kept edit stays too"
    );
    assert!(open.iter().any(|(_, code)| *code == 400));
}

// ---- which account sync belongs to, across a relaunch ----

#[tokio::test]
async fn enabling_records_the_account_and_signing_out_forgets_it() {
    let h = harness(false).await;

    h.enable(FirstRunChoice::Connect).await.unwrap();
    assert_eq!(h.markers.enabled_for().as_deref(), Some("user-1"));

    h.controller.disable(&h.db, false).await.unwrap();
    assert_eq!(h.markers.enabled_for(), None);
}

/// user-1's session was refused in the background; user-2 signed in and
/// cancelled the switch question, so user-1's triggers and queue are still
/// here. The next launch, signed in as user-2, must not connect them.
#[tokio::test]
async fn after_a_cancelled_switch_a_relaunch_asks_instead_of_connecting() {
    let h = harness(true).await;
    let pending = refused_in_the_background_with_pending(&h).await;
    let rows = h.synced_rows().await;
    let prepared = h
        .controller
        .prepare(&h.db, h.tokens.clone(), &h.other_session())
        .await
        .unwrap();
    assert_eq!(prepared.switched_from.as_deref(), Some("user-1"));
    // Cancel: nothing more happens. Then the app is relaunched.
    let relaunched = SyncController::new("device-1", h.events.clone(), h.markers.clone());

    let resumed = relaunched
        .resume(&h.db, h.tokens.clone(), Some(&h.other_session()), None)
        .await
        .unwrap();

    assert!(!resumed);
    assert!(!relaunched.inner.lock().await.connected);
    let status = relaunched.latest_status();
    assert_eq!(status.state, SyncState::Switched);
    assert_eq!(
        status.message.as_deref(),
        Some("user-1"),
        "names the account for the choice"
    );
    // Connecting anyway is refused too.
    let err = relaunched
        .enable(
            &h.db,
            h.tokens.clone(),
            &h.other_session(),
            FirstRunChoice::Connect,
        )
        .await
        .unwrap_err();
    assert!(err.starts_with(SWITCHED), "{err}");
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(h.queue_len().await, pending, "the queue is untouched");
    assert_eq!(h.synced_rows().await, rows);
    let requests_before = h.mock.uploads().len();

    // user-2 keeps the server's copy.
    relaunched
        .enable(
            &h.db,
            h.tokens.clone(),
            &h.other_session(),
            FirstRunChoice::DiscardLocal,
        )
        .await
        .unwrap();

    assert_eq!(
        requests_before, 0,
        "nothing of user-1's was uploaded before the choice"
    );
    assert_eq!(h.synced_rows().await, 0);
    assert_eq!(h.queue_len().await, 0);
    assert_eq!(h.markers.enabled_for().as_deref(), Some("user-2"));
    assert!(relaunched.inner.lock().await.connected);
}

/// A device that turned sync on before the marker existed: no switch was
/// ever recorded, so sync is the signed-in account's.
#[tokio::test]
async fn a_device_from_before_the_marker_adopts_the_signed_in_account() {
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;
    assert_eq!(h.markers.enabled_for(), None);

    assert!(h.resume().await.unwrap());

    assert_eq!(h.markers.enabled_for().as_deref(), Some("user-1"));
    assert!(h.controller.inner.lock().await.connected);
}
