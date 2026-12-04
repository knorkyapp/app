//! Halting and starting again. `powersync` 0.0.7 reconnected by itself
//! after `disconnect()` and uploaded nothing queued on `connect()`; these pin
//! down that the SDK no longer does either, now that nothing works around it.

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

/// A start that cannot connect the SDK leaves sync disconnected.
#[tokio::test]
async fn a_start_that_cannot_connect_leaves_sync_disconnected() {
    let h = harness_that_cannot_connect().await;

    assert!(h.enable(FirstRunChoice::Connect).await.is_err());

    assert!(!h.controller.inner.lock().await.connected);
}

/// After a restart — even one racing a local write — the download side asks
/// the API for a token again, with nothing queued that an upload could be
/// asking for. `powersync` 0.0.7 could ignore a `connect()` that came while
/// its download side was waiting to retry.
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

/// After a halt the SDK stays stopped: past its retry delay (5 s), it asks
/// the API for nothing — no token, no upload.
#[tokio::test(flavor = "multi_thread")]
async fn after_a_halt_nothing_reaches_the_api() {
    let requests = Arc::new(AtomicUsize::new(0));
    let counted = requests.clone();
    let mock = MockApi::start_with(move |_| {
        counted.fetch_add(1, Ordering::SeqCst);
        (503, json!({ "error": "unavailable in tests" }).to_string())
    });
    let h = harness_with(mock).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    assert!(
        within(Duration::from_secs(6), || requests.load(Ordering::SeqCst)
            > 0)
        .await,
        "the SDK asked for a token once connected"
    );

    halt(&h).await;
    let before = requests.load(Ordering::SeqCst);
    h.write(|c| workspace(c, "queued while halted")).await;
    tokio::time::sleep(Duration::from_secs(7)).await;

    assert_eq!(
        requests.load(Ordering::SeqCst),
        before,
        "nothing after the halt"
    );
}

/// A change queued while sync was halted goes out when it starts again,
/// with no further local write: the SDK uploads what is queued as it
/// connects. 0.0.7 did not, and needed a no-op write to wake it.
#[tokio::test]
async fn a_change_queued_while_halted_uploads_on_restart_without_another_write() {
    let h = harness_with(uploads_only()).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    halt(&h).await;
    h.write(|c| workspace(c, "queued while halted")).await;
    assert_eq!(h.queue_len().await, 1);

    restart(&h).await;

    let deadline = Instant::now() + Duration::from_secs(10);
    while h.queue_len().await > 0 && Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(h.queue_len().await, 0, "the queued change was uploaded");
    assert_eq!(h.mock.uploads().len(), 1);
}

/// Before the API has named the service's address, sync connects with the
/// API's own address standing in. The first token names the real one: the
/// controller remembers it and asks the app to connect again. Connected
/// with it, the next token is taken and the app is not asked again.
#[tokio::test(flavor = "multi_thread")]
async fn a_token_for_another_address_is_remembered_and_connected_to() {
    // nothing listens there: the SDK takes the token, fails to connect, retries
    const SERVICE: &str = "http://127.0.0.1:9";
    let token_requests = Arc::new(AtomicUsize::new(0));
    let counted = token_requests.clone();
    let mock = MockApi::start_with(move |request| match request.path.as_str() {
        "/sync/token" => {
            counted.fetch_add(1, Ordering::SeqCst);
            let token = json!({ "token": "ps", "endpoint": SERVICE, "expiresAt": 1 });
            (200, token.to_string())
        }
        "/sync/status" => (200, json!({ "hasData": false, "rows": 0 }).to_string()),
        _ => (503, json!({ "error": "unavailable in tests" }).to_string()),
    });
    let h = harness_with(mock).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();

    assert!(
        within(Duration::from_secs(6), || h
            .events
            .moved
            .load(Ordering::SeqCst)
            == 1)
        .await,
        "the app was asked to connect again"
    );
    assert_eq!(
        SyncMarkers::service_endpoint(&*h.markers, h.mock.base.trim_end_matches('/')).as_deref(),
        Some(SERVICE),
        "the address is kept for the next launch"
    );

    h.controller.reconnect(&h.db).await.unwrap();
    let before = token_requests.load(Ordering::SeqCst);
    assert!(
        within(Duration::from_secs(8), || token_requests
            .load(Ordering::SeqCst)
            > before)
        .await,
        "connected again, the SDK asked for a token"
    );
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(
        h.events.moved.load(Ordering::SeqCst),
        1,
        "the token named the address it is connected with"
    );
}

/// Halted since the app was asked to connect again, sync stays halted: a
/// sign-out in between has the last word.
#[tokio::test]
async fn reconnect_leaves_a_halted_sync_halted() {
    let h = harness(false).await;
    h.enable(FirstRunChoice::Connect).await.unwrap();
    halt(&h).await;

    h.controller.reconnect(&h.db).await.unwrap();

    assert!(!h.controller.inner.lock().await.connected);
}
