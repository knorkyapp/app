//! Halting and starting again under `powersync` 0.0.7's reconnect defects
//! (`sync/connection.rs`): the one connector and its slot, and the upload
//! nudge.

use super::*;

use std::sync::atomic::AtomicUsize;
use std::time::{Duration, Instant};

use crate::sync::test_support::apply_all;

/// Uploads are applied; every other request but `/sync/status` fails, so
/// the SDK never opens a download stream — and so never uploads on its own
/// account after connecting.
fn uploads_only() -> MockApi {
    MockApi::start_with(|request| match request.path.as_str() {
        "/sync/upload" => (200, apply_all(request)),
        "/sync/status" => (200, json!({ "hasData": false, "rows": 0 }).to_string()),
        _ => (503, json!({ "error": "unavailable in tests" }).to_string()),
    })
}

async fn halt(h: &Harness) {
    let mut state = h.controller.inner.lock().await;
    h.controller.halt(&mut state, &h.db).await.unwrap();
}

async fn restart(h: &Harness) {
    let mut state = h.controller.inner.lock().await;
    h.controller.restart(&mut state, &h.db, true).await.unwrap();
}

/// Polls `done` for at most `within`.
async fn within(within: Duration, mut done: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + within;
    while Instant::now() < deadline {
        if done() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    done()
}

#[tokio::test]
async fn a_halt_cuts_the_connection_and_a_start_restores_it() {
    let h = harness(false).await;
    assert!(
        h.controller.shared.connection.is_cut(),
        "cut until sync starts"
    );
    h.enable(FirstRunChoice::Connect).await.unwrap();
    assert!(!h.controller.shared.connection.is_cut());

    halt(&h).await;
    assert!(h.controller.shared.connection.is_cut());

    restart(&h).await;
    assert!(!h.controller.shared.connection.is_cut());

    h.controller.disable(&h.db, false).await.unwrap();
    assert!(
        h.controller.shared.connection.is_cut(),
        "signed out: cut for good"
    );
}

/// A start that cannot connect the SDK leaves nothing for its retries to
/// reach.
#[tokio::test]
async fn a_start_that_cannot_connect_leaves_the_connection_cut() {
    let h = harness_that_cannot_connect().await;

    assert!(h.enable(FirstRunChoice::Connect).await.is_err());

    assert!(h.controller.shared.connection.is_cut());
}

/// The connector holds the database handle, so a new handle — the one a
/// database move installs at the next launch — gets a new connector.
#[tokio::test]
async fn a_new_database_handle_gets_a_new_connector() {
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    let first = h.db.epoch();
    assert_eq!(h.controller.shared.connection.built_for(), Some(first));

    halt(&h).await;
    h.db.install(db::open(h._dir.path().join("moved.db")).await.unwrap())
        .await;
    restart(&h).await;

    assert_ne!(h.db.epoch(), first);
    assert_eq!(
        h.controller.shared.connection.built_for(),
        Some(h.db.epoch())
    );
}

/// The SDK keeps the options it was first given and may ignore a later
/// `connect()`; its download side then retries with what it kept. That is
/// the controller's one connector, so after a restart — even one racing a
/// local write — the download side asks the live API for a token again,
/// with nothing queued that an upload could be asking for.
#[tokio::test(flavor = "multi_thread")]
async fn after_a_restart_the_download_side_asks_the_live_api_again() {
    let token_requests = Arc::new(AtomicUsize::new(0));
    let counted = token_requests.clone();
    let mock = MockApi::start_with(move |request| {
        if request.path == "/sync/token" {
            counted.fetch_add(1, Ordering::SeqCst);
        }
        (503, json!({ "error": "unavailable in tests" }).to_string())
    });
    let h = harness_with(mock).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    assert!(
        within(Duration::from_secs(6), || token_requests
            .load(Ordering::SeqCst)
            > 0)
        .await,
        "the download side asked for a token once connected"
    );

    halt(&h).await;
    let before = token_requests.load(Ordering::SeqCst);
    // The writer is busy while sync starts again; nothing it writes queues.
    let busy_writer = h.db.write(|c| {
        std::thread::sleep(Duration::from_millis(300));
        c.execute("DELETE FROM sync_rejections", [])
            .map_err(|e| e.to_string())
    });
    let (_, written) = tokio::join!(restart(&h), busy_writer);
    written.unwrap();

    assert_eq!(h.queue_len().await, 0, "no upload is pending");
    assert!(
        within(Duration::from_secs(6), || token_requests
            .load(Ordering::SeqCst)
            > before)
        .await,
        "the download side asked the live API for a token after the restart"
    );
}

/// A change queued while sync was halted goes out when it starts again,
/// with no further local write — `connect()` alone does not upload it.
#[tokio::test]
async fn a_change_queued_while_halted_uploads_on_restart_without_another_write() {
    let h = harness_with(uploads_only()).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    halt(&h).await;
    h.write(|c| db::create_workspace(c, workspace("queued while halted")).unwrap())
        .await;
    assert_eq!(h.queue_len().await, 1);

    restart(&h).await;

    let deadline = Instant::now() + Duration::from_secs(10);
    while h.queue_len().await > 0 && Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(h.queue_len().await, 0, "the queued change was uploaded");
    assert_eq!(h.mock.uploads().len(), 1);
}
