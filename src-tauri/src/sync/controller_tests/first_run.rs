//! prepare, enable and resume.

use super::*;

// ---- prepare ----

#[tokio::test]
async fn prepare_on_a_fresh_device_against_an_empty_account() {
    let h = harness(false).await;
    assert_eq!(
        h.prepare().await.unwrap(),
        Prepared {
            already_enabled: false,
            local_rows: 0,
            server_has_data: false,
            switched_from: None
        }
    );
}

#[tokio::test]
async fn prepare_with_local_rows_against_an_account_with_data() {
    let h = harness(true).await;
    h.write(|c| {
        seed_rows(c);
    })
    .await;
    assert_eq!(
        h.prepare().await.unwrap(),
        Prepared {
            already_enabled: false,
            local_rows: 4,
            server_has_data: true,
            switched_from: None
        }
    );
    assert_eq!(h.mock.requests()[0].path, "/sync/status");
}

#[tokio::test]
async fn prepare_with_local_rows_against_an_empty_account() {
    let h = harness(false).await;
    h.write(|c| {
        seed_rows(c);
    })
    .await;
    assert_eq!(
        h.prepare().await.unwrap(),
        Prepared {
            already_enabled: false,
            local_rows: 4,
            server_has_data: false,
            switched_from: None
        }
    );
}

#[tokio::test]
async fn prepare_counts_the_lone_default_workspace_as_nothing() {
    let h = harness(true).await;
    h.write(seed_default_workspace).await;
    assert_eq!(
        h.prepare().await.unwrap(),
        Prepared {
            already_enabled: false,
            local_rows: 0,
            server_has_data: true,
            switched_from: None
        }
    );
}

#[tokio::test]
async fn prepare_when_already_enabled_does_not_ask_the_server() {
    let h = harness(true).await;
    h.write(|c| {
        seed_rows(c);
        triggers::install(c).unwrap();
    })
    .await;
    assert_eq!(
        h.prepare().await.unwrap(),
        Prepared {
            already_enabled: true,
            local_rows: 4,
            server_has_data: false,
            switched_from: None
        }
    );
    assert!(
        h.mock.requests().is_empty(),
        "an offline launch must still be able to connect"
    );
}

#[tokio::test]
async fn prepare_refuses_a_session_without_a_data_server() {
    let h = harness(false).await;
    let mut old = h.session();
    old.api_url = None;
    let err = h
        .controller
        .prepare(&h.db, h.tokens.clone(), &old)
        .await
        .unwrap_err();
    assert!(err.contains("sign in again"), "{err}");
}

#[tokio::test]
async fn prepare_reports_an_unreachable_server() {
    let h = harness(false).await;
    let offline = session("http://127.0.0.1:1");
    let err = h
        .controller
        .prepare(&h.db, h.tokens.clone(), &offline)
        .await
        .unwrap_err();
    assert!(err.contains("could not be reached"), "{err}");
}

// ---- enable ----

#[tokio::test]
async fn discard_local_empties_every_synced_table_and_queues_nothing() {
    let h = harness(true).await;
    h.write(|c| {
        seed_rows(c);
    })
    .await;

    h.enable(FirstRunChoice::DiscardLocal).await.unwrap();

    assert_eq!(h.synced_rows().await, 0);
    assert_eq!(h.queue_len().await, 0);
    assert!(h.triggers_installed().await);
}

#[tokio::test]
async fn upload_local_queues_one_backfill_put_per_row() {
    let h = harness(false).await;
    let rows = h.write(seed_rows).await;

    h.enable(FirstRunChoice::UploadLocal).await.unwrap();

    let queued = h.queued().await;
    assert_eq!(queued.len() as i64, rows);
    for entry in &queued {
        assert_eq!(entry["op"], "PUT", "{entry}");
        assert_eq!(entry["metadata"], "backfill", "{entry}");
    }
    assert!(h.triggers_installed().await);
    // Writes after enabling are queued by the triggers.
    h.write(|c| {
        workspace(c, "Later");
    })
    .await;
    assert_eq!(h.queue_len().await, rows + 1);
}

#[tokio::test]
async fn connect_with_local_rows_and_no_triggers_is_refused() {
    let h = harness(true).await;
    h.write(|c| {
        seed_rows(c);
    })
    .await;

    let err = h.enable(FirstRunChoice::Connect).await.unwrap_err();

    assert!(err.contains("upload or discard"), "{err}");
    assert!(!h.triggers_installed().await);
    assert_eq!(h.queue_len().await, 0);
    assert_eq!(h.synced_rows().await, 4);
}

#[tokio::test]
async fn connect_on_an_empty_device_installs_the_triggers_without_a_backfill() {
    let h = harness(true).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    assert!(h.triggers_installed().await);
    assert_eq!(h.queue_len().await, 0);
}

#[tokio::test]
async fn connect_when_already_enabled_keeps_the_queue() {
    let h = harness(true).await;
    let pending = enabled_with_pending(&h).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    assert_eq!(h.queue_len().await, pending);
}

#[tokio::test]
async fn the_lone_default_workspace_can_be_discarded_or_uploaded() {
    // Such a device takes DiscardLocal against an account with data,
    // UploadLocal against an empty one — both must be accepted.
    let discard = harness(true).await;
    discard.write(seed_default_workspace).await;
    discard.enable(FirstRunChoice::DiscardLocal).await.unwrap();
    assert_eq!(discard.synced_rows().await, 0);
    assert_eq!(discard.queue_len().await, 0);

    let upload = harness(false).await;
    upload.write(seed_default_workspace).await;
    upload.enable(FirstRunChoice::UploadLocal).await.unwrap();
    let queued = upload.queued().await;
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0]["type"], "workspaces");
    assert_eq!(queued[0]["data"]["name"], "My Workspace");
}

/// Discarding while sync is on is how another account takes over a device
/// whose previous session was refused in the background (`account_switch`).
#[tokio::test]
async fn upload_local_forgets_task_numbers_without_queuing_the_clear() {
    // The account numbers the uploaded tasks itself; a number kept here
    // could change once its own arrives.
    let h = harness(false).await;
    let rows = h.write(seed_numbered_rows).await;

    h.enable(FirstRunChoice::UploadLocal).await.unwrap();

    assert_eq!(
        h.count("SELECT count(*) FROM tasks WHERE number IS NOT NULL")
            .await,
        0
    );
    let queued = h.queued().await;
    assert_eq!(queued.len() as i64, rows, "only the back-fill: {queued:?}");
    assert!(queued.iter().all(|e| e["metadata"] == "backfill"));
}

#[tokio::test]
async fn upload_is_refused_once_sync_is_on() {
    let h = harness(true).await;
    let pending = enabled_with_pending(&h).await;
    assert!(h.enable(FirstRunChoice::UploadLocal).await.is_err());
    assert_eq!(h.queue_len().await, pending, "nothing queued twice");
    assert_eq!(h.synced_rows().await, 4);
}

#[tokio::test]
async fn enable_shows_the_status_as_no_longer_off() {
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    // The watcher publishes as soon as it starts.
    for _ in 0..50 {
        if h.controller.latest_status().state != SyncState::Off {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_ne!(h.controller.latest_status().state, SyncState::Off);
    assert!(!h.events.statuses.lock().unwrap().is_empty());
}

// ---- resume ----

/// Triggers as an older build left them: the workspaces UPDATE trigger
/// was created before `icon` was a synced column, so the column list the
/// core baked into it lacks `icon`.
///
/// (Adding a column with `ALTER TABLE` alone would not reproduce this:
/// the synced columns come from schema.sql, not from the live table, so
/// a column only the test adds is never synced by any trigger. A real
/// migration adds the column to schema.sql as well — which is what this
/// simulates from the other side.)
async fn install_triggers_from_an_older_build(h: &Harness) {
    h.write(|c| {
        triggers::install(c).unwrap();
        let mut old = raw_table("workspaces");
        let schema = old.schema.as_mut().unwrap();
        schema.synced_columns = Some(
            table_columns("workspaces")
                .into_iter()
                .filter(|col| col != "id" && col != "_extra" && col != "icon")
                .map(Into::into)
                .collect(),
        );
        let json = serde_json::to_string(&old).unwrap();
        c.execute_batch("DROP TRIGGER sync_crud_workspaces_update").unwrap();
        c.query_row(
            "SELECT powersync_create_raw_table_crud_trigger(?1, 'sync_crud_workspaces_update', 'UPDATE')",
            [json],
            |_| Ok(()),
        )
        .unwrap();
    })
    .await;
}

async fn set_only_the_icon(h: &Harness, icon: &str) {
    let icon = icon.to_string();
    h.write(move |c| {
        c.execute("UPDATE workspaces SET icon = ?1", [icon])
            .unwrap();
    })
    .await;
}

#[tokio::test]
async fn resume_reinstalls_the_triggers_so_a_newer_column_is_uploaded() {
    let h = harness(false).await;
    h.write(|c| {
        workspace(c, "WS");
    })
    .await;
    install_triggers_from_an_older_build(&h).await;
    // The stale trigger does not see the column at all.
    set_only_the_icon(&h, "old").await;
    assert_eq!(
        h.queue_len().await,
        0,
        "precondition: the old trigger ignores icon"
    );

    assert!(h.resume().await.unwrap());

    set_only_the_icon(&h, "new").await;
    let queued = h.queued().await;
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0]["op"], "PATCH");
    assert_eq!(queued[0]["data"]["icon"], "new", "{}", queued[0]);
}

/// A device whose sync is meant to be on, but cannot connect: the status
/// says so instead of "off".
#[tokio::test]
async fn a_resume_that_cannot_start_says_sync_is_stuck() {
    let h = harness_that_cannot_connect().await;
    h.write(|c| triggers::install(c).unwrap()).await;

    let err = h.resume().await.unwrap_err();

    let status = h.controller.latest_status();
    assert_eq!(status.state, SyncState::Stuck, "{status:?}");
    assert!(
        status.message.unwrap().contains(&err),
        "the reason is shown"
    );
}

#[tokio::test]
async fn resume_does_nothing_when_signed_out_or_sync_was_off() {
    let h = harness(false).await;
    // Signed out, triggers present.
    h.write(|c| triggers::install(c).unwrap()).await;
    let resumed = h
        .controller
        .resume(&h.db, h.tokens.clone(), None, None)
        .await
        .unwrap();
    assert!(!resumed);

    // Signed in, triggers absent.
    let fresh = harness(false).await;
    assert!(!fresh.resume().await.unwrap());
    assert!(!fresh.triggers_installed().await);
    assert!(fresh.mock.requests().is_empty());
}

#[tokio::test]
async fn resume_stays_paused_for_a_refused_protocol_and_says_so() {
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;

    let resumed = h
        .controller
        .resume(&h.db, h.tokens.clone(), Some(&h.session()), Some(PROTOCOL))
        .await
        .unwrap();

    assert!(!resumed);
    assert_eq!(h.controller.latest_status().state, SyncState::Paused);
    tokio::time::sleep(Duration::from_millis(100)).await;
    let paths: Vec<String> = h.mock.requests().into_iter().map(|r| r.path).collect();
    assert_eq!(
        paths,
        vec!["/sync/status"],
        "a paused device only asks whether the server takes it again; it must not reconnect"
    );
}

/// The server was changed to take this build's protocol again (or was
/// updated, for one older than the app): the pause ends by itself, with no
/// update and nothing for the user to do.
#[tokio::test]
async fn resume_ends_the_pause_once_the_server_takes_this_protocol_again() {
    let h = harness_with(MockApi::start_with(|request| match request.path.as_str() {
        "/sync/status" => (
            200,
            json!({ "hasData": false, "rows": 0, "minProtocol": PROTOCOL - 1, "protocol": PROTOCOL })
                .to_string(),
        ),
        _ => (503, json!({ "error": "unavailable in tests" }).to_string()),
    }))
    .await;
    h.write(|c| triggers::install(c).unwrap()).await;
    h.markers.set_paused_for(Some(PROTOCOL));

    let resumed = h
        .controller
        .resume(&h.db, h.tokens.clone(), Some(&h.session()), Some(PROTOCOL))
        .await
        .unwrap();

    assert!(resumed);
    assert_eq!(h.markers.paused_for(), None);
    assert!(!h.controller.shared.paused.load(Ordering::SeqCst));
}

/// A server that takes only newer protocols, or one too old to say: the
/// pause stays.
#[tokio::test]
async fn resume_stays_paused_while_the_server_still_refuses_this_protocol() {
    let h = harness_with(MockApi::start_with(|request| match request.path.as_str() {
        "/sync/status" => (
            200,
            json!({ "hasData": false, "rows": 0, "minProtocol": PROTOCOL + 1, "protocol": PROTOCOL + 1 })
                .to_string(),
        ),
        _ => (503, json!({ "error": "unavailable in tests" }).to_string()),
    }))
    .await;
    h.write(|c| triggers::install(c).unwrap()).await;

    let resumed = h
        .controller
        .resume(&h.db, h.tokens.clone(), Some(&h.session()), Some(PROTOCOL))
        .await
        .unwrap();

    assert!(!resumed);
    assert_eq!(h.controller.latest_status().state, SyncState::Paused);
}

#[tokio::test]
async fn a_pause_for_an_older_protocol_does_not_stop_a_newer_build() {
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;
    let resumed = h
        .controller
        .resume(
            &h.db,
            h.tokens.clone(),
            Some(&h.session()),
            Some(PROTOCOL - 1),
        )
        .await
        .unwrap();
    assert!(resumed);
}

#[tokio::test]
async fn the_connectors_pause_is_passed_on_and_remembered() {
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    let db = h.db.database().await.unwrap();

    h.controller.shared.pause(PROTOCOL, db);

    assert_eq!(h.markers.paused_for(), Some(PROTOCOL));
    assert!(h.controller.shared.paused.load(Ordering::SeqCst));
}

#[tokio::test]
async fn a_pause_ends_the_watcher_so_it_holds_no_database_clone() {
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    let db = h.db.database().await.unwrap();

    h.controller.shared.pause(PROTOCOL, db);

    // Usually a few milliseconds; generous because under a loaded machine
    // the watcher can wait seconds for its next turn on the database.
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    let mut ended = false;
    while std::time::Instant::now() < deadline {
        let state = h.controller.inner.lock().await;
        if state.watcher.as_ref().is_some_and(|w| w.is_finished()) {
            ended = true;
            break;
        }
        drop(state);
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(ended, "the watcher must end once sync is paused");
    assert_eq!(h.controller.latest_status().state, SyncState::Paused);
}

#[tokio::test]
async fn resume_does_not_undo_a_sign_out_that_got_the_lock_first() {
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;
    let h = &h;
    let session = h.session();
    // A sign-out in progress: it holds the lock, and removes the triggers
    // only after resume has had every chance to look at them.
    let held = h.controller.inner.lock().await;
    let sign_out = async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        h.write(|c| triggers::remove(c).unwrap()).await;
        drop(held);
    };
    let resume = h
        .controller
        .resume(&h.db, h.tokens.clone(), Some(&session), None);

    let (resumed, ()) = tokio::join!(resume, sign_out);

    assert!(!resumed.unwrap(), "resume must see the sign-out's result");
    assert!(!h.triggers_installed().await);
    assert!(!h.controller.inner.lock().await.connected);
}

// ---- connect after an update ----

/// The triggers on one table, named as `triggers::install` names them.
const WIDGET_TRIGGERS: &str = "SELECT count(*) FROM sqlite_master \
     WHERE type = 'trigger' AND name IN ('sync_crud_dashboard_widgets_insert', \
     'sync_crud_dashboard_widgets_update', 'sync_crud_dashboard_widgets_delete')";

#[tokio::test]
async fn connecting_again_refreshes_an_older_builds_triggers() {
    let h = harness(false).await;
    // An older build's set: the same triggers, but none on a table it did not
    // sync yet, left behind by a launch without a stored session.
    h.write(|c| {
        triggers::install(c).unwrap();
        for op in ["insert", "update", "delete"] {
            c.execute_batch(&format!(
                "DROP TRIGGER \"sync_crud_dashboard_widgets_{op}\""
            ))
            .unwrap();
        }
    })
    .await;
    assert_eq!(h.count(WIDGET_TRIGGERS).await, 0);

    h.write(|c| connect_only(c).unwrap()).await;
    assert_eq!(h.count(WIDGET_TRIGGERS).await, 3);
}
