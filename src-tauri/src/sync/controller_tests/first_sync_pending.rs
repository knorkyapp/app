//! `SyncController::first_sync_pending` — the pure DB read `App.vue`'s
//! launch-time `ensureDefault` gate awaits instead of the SDK's in-memory
//! status, so it cannot race the controller's own spawned `resume()`.

use super::*;

#[tokio::test]
async fn false_when_triggers_are_not_installed() {
    let h = harness(false).await;
    assert!(!h.triggers_installed().await);

    assert!(!h.first_sync_pending().await);
}

#[tokio::test]
async fn true_when_triggers_are_installed_and_nothing_has_synced_yet() {
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;
    assert!(h.triggers_installed().await);

    assert!(h.first_sync_pending().await);
}

#[tokio::test]
async fn false_once_a_full_checkpoint_has_been_applied() {
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;
    h.simulate_completed_sync().await;

    assert!(!h.first_sync_pending().await);
}

#[tokio::test]
async fn true_while_the_needs_resync_marker_is_set_even_if_a_sync_completed_before() {
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;
    h.simulate_completed_sync().await;
    h.markers.set_needs_resync(true);

    assert!(h.first_sync_pending().await);
}

#[tokio::test]
async fn false_when_the_needs_resync_marker_is_set_but_triggers_are_not_installed() {
    // The marker alone must not out-vote "sync is not meant to be on for
    // this device at all" — triggers absent is the more fundamental fact.
    let h = harness(false).await;
    h.markers.set_needs_resync(true);

    assert!(!h.first_sync_pending().await);
}

#[tokio::test]
async fn powersync_clear_undoes_a_completed_sync() {
    let h = harness(false).await;
    h.write(|c| triggers::install(c).unwrap()).await;
    h.simulate_completed_sync().await;
    assert!(!h.first_sync_pending().await);

    h.write(|c| with_savepoint(c, "test", || clear_server_state(c)).unwrap())
        .await;

    assert!(h.first_sync_pending().await);
}
