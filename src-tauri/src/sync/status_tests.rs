use super::*;

use powersync::error::PowerSyncError;
use serde_json::json;

use crate::sync::http::ApiError;

fn err(message: &str) -> Option<SyncError> {
    Some(SyncError::from_message(message.to_string()))
}

/// What the SDK reports when our connector fails with `e` — built from
/// `ApiError` itself, so rewording it cannot silently break the classifier.
fn from_connector(e: ApiError) -> String {
    PowerSyncError::upload_error(e).to_string()
}

fn refused() -> String {
    from_connector(ApiError::Refused(400, "missing header".into()))
}

fn sign_in_refused() -> String {
    from_connector(ApiError::Unauthorized)
}

const OFFLINE: &str =
    "HTTP error: error sending request for url (http://127.0.0.1:8090/sync/stream)";
const BROKEN_CHECKPOINT: &str = "SQLite: constraint failed";

fn active() -> StatusSnapshot {
    StatusSnapshot {
        active: true,
        ..Default::default()
    }
}

#[test]
fn status_view_over_every_state() {
    let online = StatusSnapshot {
        connected: true,
        ..active()
    };
    let two_min = Some(STUCK_AFTER);
    let just_under = Some(STUCK_AFTER - Duration::from_secs(1));
    let broken = StatusSnapshot {
        download_error: err(BROKEN_CHECKPOINT),
        ..online.clone()
    };
    let offline = StatusSnapshot {
        download_error: err(OFFLINE),
        ..active()
    };
    let wedged = StatusSnapshot {
        upload_error: err(&refused()),
        downloading: true,
        ..online.clone()
    };
    let signed_out = StatusSnapshot {
        download_error: err(&sign_in_refused()),
        ..active()
    };
    let cases: Vec<(&str, StatusSnapshot, bool, Option<Duration>, SyncState)> = vec![
        (
            "signed out",
            StatusSnapshot::default(),
            false,
            None,
            SyncState::Off,
        ),
        (
            "paused while off",
            StatusSnapshot::default(),
            true,
            None,
            SyncState::Paused,
        ),
        (
            "just asked to connect",
            active(),
            false,
            None,
            SyncState::Connecting,
        ),
        ("connected", online.clone(), false, None, SyncState::Online),
        (
            "downloading",
            StatusSnapshot {
                downloading: true,
                ..online.clone()
            },
            false,
            None,
            SyncState::Online,
        ),
        (
            "cannot reach the server",
            offline.clone(),
            false,
            None,
            SyncState::Offline,
        ),
        (
            "a broken checkpoint, briefly",
            broken.clone(),
            false,
            just_under,
            SyncState::Online,
        ),
        (
            "a broken checkpoint for two minutes",
            broken.clone(),
            false,
            two_min,
            SyncState::Stuck,
        ),
        (
            "uploads wedged, downloads look healthy",
            wedged,
            false,
            two_min,
            SyncState::Stuck,
        ),
        (
            "paused wins over stuck",
            broken,
            true,
            two_min,
            SyncState::Paused,
        ),
        (
            "paused wins over offline",
            offline,
            true,
            None,
            SyncState::Paused,
        ),
        (
            "paused wins over online",
            online,
            true,
            None,
            SyncState::Paused,
        ),
        (
            "the sign-in was refused",
            signed_out.clone(),
            false,
            None,
            SyncState::SignIn,
        ),
        (
            "sign in wins over stuck",
            signed_out.clone(),
            false,
            two_min,
            SyncState::SignIn,
        ),
        (
            "paused wins over sign in",
            signed_out,
            true,
            None,
            SyncState::Paused,
        ),
    ];
    for (name, snapshot, paused, age, expected) in cases {
        assert_eq!(
            status_view(&snapshot, 0, 0, paused, age).state,
            expected,
            "{name}"
        );
    }
}

#[test]
fn status_view_carries_counts_activity_and_the_error() {
    let s = StatusSnapshot {
        connected: true,
        uploading: true,
        downloading: true,
        upload_error: err(&refused()),
        last_synced_at: Some("2026-09-29T10:00:00.000Z".into()),
        ..active()
    };
    let view = status_view(&s, 7, 2, false, None);
    assert_eq!(
        view,
        SyncStatusView {
            state: SyncState::Online,
            uploading: true,
            downloading: true,
            last_synced_at: Some("2026-09-29T10:00:00.000Z".into()),
            pending: 7,
            rejections: 2,
            message: Some(refused()),
        }
    );
    // A download error is the more important message.
    let both = StatusSnapshot {
        download_error: err(OFFLINE),
        ..s
    };
    assert_eq!(
        status_view(&both, 0, 0, false, None).message.as_deref(),
        Some(OFFLINE)
    );
}

#[test]
fn a_signed_out_view_shows_no_activity_but_keeps_the_counts() {
    let stale = StatusSnapshot {
        uploading: true,
        downloading: true,
        ..Default::default()
    };
    let view = status_view(&stale, 3, 1, false, None);
    assert_eq!(view.state, SyncState::Off);
    assert!(!view.uploading && !view.downloading);
    assert_eq!((view.pending, view.rejections), (3, 1));
}

#[test]
fn status_view_serialises_for_the_ui() {
    let v = serde_json::to_value(status_view(&active(), 3, 1, false, None)).unwrap();
    assert_eq!(
        v,
        json!({ "state": "connecting", "uploading": false, "downloading": false,
                "lastSyncedAt": null, "pending": 3, "rejections": 1, "message": null })
    );
}

#[test]
fn errors_are_sorted_by_what_waiting_does() {
    let status = |code: u16| format!("Unexpected HTTP status code from PowerSync service: {code}");
    let cases: Vec<(String, ErrorKind)> = vec![
        (OFFLINE.into(), ErrorKind::Transient),
        ("IO error: connection reset".into(), ErrorKind::Transient),
        (status(503), ErrorKind::Transient),
        (status(429), ErrorKind::Transient),
        (
            from_connector(ApiError::Retryable("502: bad gateway".into())),
            ErrorKind::Transient,
        ),
        (sign_in_refused(), ErrorKind::SignIn),
        (status(401), ErrorKind::SignIn),
        (status(403), ErrorKind::SignIn),
        (
            "The PowerSync service did not accept credentials returned by connector".into(),
            ErrorKind::SignIn,
        ),
        (refused(), ErrorKind::Persistent),
        (
            from_connector(ApiError::UpgradeRequired),
            ErrorKind::Persistent,
        ),
        (BROKEN_CHECKPOINT.into(), ErrorKind::Persistent),
        (status(400), ErrorKind::Persistent),
    ];
    for (message, kind) in cases {
        assert_eq!(
            SyncError::from_message(message.clone()).kind,
            kind,
            "{message}"
        );
    }
}

#[test]
fn a_refused_sign_in_says_to_sign_in_again_not_to_resync() {
    let refused_for_long = StatusSnapshot {
        download_error: err(&sign_in_refused()),
        ..active()
    };
    let view = status_view(&refused_for_long, 0, 0, false, Some(STUCK_AFTER * 10));
    assert_eq!(view.state, SyncState::SignIn);
    assert_eq!(
        view.message.as_deref(),
        Some("sign out and sign in again to keep syncing")
    );
    assert_eq!(serde_json::to_value(view.state).unwrap(), json!("signin"));
}

#[test]
fn stuck_only_after_two_minutes_of_a_persistent_error() {
    let t0 = Instant::now();
    let at = |secs: u64| t0 + Duration::from_secs(secs);
    let broken = StatusSnapshot {
        connected: true,
        download_error: err(BROKEN_CHECKPOINT),
        ..active()
    };
    let healthy = StatusSnapshot {
        connected: true,
        ..active()
    };
    let mut tracker = StatusTracker::new(None);
    let mut state_at = |s: &StatusSnapshot, secs| tracker.step(s, 0, 0, false, at(secs)).0.state;

    assert_eq!(state_at(&broken, 0), SyncState::Online);
    assert_eq!(state_at(&broken, 119), SyncState::Online);
    assert_eq!(state_at(&broken, 120), SyncState::Stuck);

    // Recovering resets the clock.
    assert_eq!(state_at(&healthy, 121), SyncState::Online);
    assert_eq!(state_at(&broken, 122), SyncState::Online);
    assert_eq!(state_at(&broken, 241), SyncState::Online);
    assert_eq!(state_at(&broken, 242), SyncState::Stuck);
}

#[test]
fn being_offline_never_turns_into_stuck() {
    let t0 = Instant::now();
    let offline = StatusSnapshot {
        download_error: err(OFFLINE),
        ..active()
    };
    let mut tracker = StatusTracker::new(None);
    tracker.step(&offline, 0, 0, false, t0);
    let (view, _) = tracker.step(&offline, 0, 0, false, t0 + Duration::from_secs(3600));
    assert_eq!(view.state, SyncState::Offline);
}

#[test]
fn wedged_uploads_count_toward_stuck_too() {
    let t0 = Instant::now();
    let wedged = StatusSnapshot {
        connected: true,
        downloading: true,
        upload_error: err(&refused()),
        ..active()
    };
    let mut tracker = StatusTracker::new(None);
    tracker.step(&wedged, 5, 0, false, t0);
    let (view, _) = tracker.step(&wedged, 5, 0, false, t0 + STUCK_AFTER);
    assert_eq!(view.state, SyncState::Stuck);
    assert_eq!(view.message.as_deref(), Some(refused().as_str()));
}

/// What the SDK really reports for a wedged queue: every status revision
/// starts with the upload state reset, and each retry is marked uploading,
/// so the error shows only between attempts.
fn flickering(wedged: &StatusSnapshot) -> [StatusSnapshot; 3] {
    let retrying = StatusSnapshot {
        upload_error: None,
        uploading: true,
        ..wedged.clone()
    };
    let between = StatusSnapshot {
        upload_error: None,
        uploading: false,
        ..wedged.clone()
    };
    [wedged.clone(), retrying, between]
}

#[test]
fn uploads_wedged_behind_a_flickering_error_are_stuck_after_two_minutes() {
    let t0 = Instant::now();
    let wedged = StatusSnapshot {
        connected: true,
        upload_error: err(&refused()),
        ..active()
    };
    let mut tracker = StatusTracker::new(None);
    let mut last = None;
    // One status every 5 s for 2 minutes, the queue never shrinking.
    for (i, secs) in (0..=120).step_by(5).enumerate() {
        let s = &flickering(&wedged)[i % 3];
        let view = tracker
            .step(s, 5, 0, false, t0 + Duration::from_secs(secs))
            .0;
        if secs < 120 {
            assert_eq!(view.state, SyncState::Online, "at {secs}s");
        }
        last = Some(view);
    }
    let view = last.unwrap();
    assert_eq!(view.state, SyncState::Stuck);
    assert_eq!(
        view.message.as_deref(),
        Some(refused().as_str()),
        "the error stays visible"
    );
    // Even at a moment the SDK shows no error at all.
    let between = &flickering(&wedged)[2];
    let (view, _) = tracker.step(between, 5, 0, false, t0 + Duration::from_secs(125));
    assert_eq!(view.state, SyncState::Stuck);
}

#[test]
fn a_shrinking_queue_resets_the_upload_clock() {
    let t0 = Instant::now();
    let at = |secs: u64| t0 + Duration::from_secs(secs);
    let wedged = StatusSnapshot {
        connected: true,
        upload_error: err(&refused()),
        ..active()
    };
    let [_, retrying, _] = flickering(&wedged);

    let mut tracker = StatusTracker::new(None);
    tracker.step(&wedged, 5, 0, false, at(0));
    // One transaction got through at 100 s: that is progress.
    tracker.step(&retrying, 4, 0, false, at(100));
    assert_eq!(
        tracker.step(&wedged, 4, 0, false, at(130)).0.state,
        SyncState::Online
    );
    assert_eq!(
        tracker.step(&wedged, 4, 0, false, at(249)).0.state,
        SyncState::Online
    );
    assert_eq!(
        tracker.step(&wedged, 4, 0, false, at(250)).0.state,
        SyncState::Stuck
    );

    // A queue growing from new local writes is not progress.
    let mut growing = StatusTracker::new(None);
    growing.step(&wedged, 5, 0, false, at(0));
    growing.step(&retrying, 6, 0, false, at(60));
    assert_eq!(
        growing.step(&wedged, 7, 0, false, at(120)).0.state,
        SyncState::Stuck
    );

    // An empty queue is healthy whatever the SDK last said.
    let (view, _) = growing.step(&retrying, 0, 0, false, at(121));
    assert_eq!(view.state, SyncState::Online);
    assert_eq!(view.message, None);
}

#[test]
fn an_offline_upload_error_stops_the_upload_clock() {
    let t0 = Instant::now();
    let wedged = StatusSnapshot {
        connected: true,
        upload_error: err(&refused()),
        ..active()
    };
    let unreachable = from_connector(ApiError::Retryable("down".into()));
    let offline = StatusSnapshot {
        upload_error: err(&unreachable),
        ..wedged.clone()
    };
    let mut tracker = StatusTracker::new(None);
    tracker.step(&wedged, 5, 0, false, t0);
    tracker.step(&offline, 5, 0, false, t0 + Duration::from_secs(60));
    let (view, _) = tracker.step(&wedged, 5, 0, false, t0 + STUCK_AFTER);
    assert_eq!(view.state, SyncState::Online);
}

#[test]
fn applied_is_reported_once_per_new_last_synced_at() {
    let t0 = Instant::now();
    let at = |stamp: Option<&str>| StatusSnapshot {
        connected: true,
        last_synced_at: stamp.map(str::to_string),
        ..active()
    };
    let mut tracker = StatusTracker::new(Some("2026-09-29T09:00:00.000Z".into()));
    let mut applied = |s: StatusSnapshot| tracker.step(&s, 0, 0, false, t0).1;

    // What the database already held at launch is not news.
    assert!(!applied(at(Some("2026-09-29T09:00:00.000Z"))));
    assert!(applied(at(Some("2026-09-29T09:05:00.000Z"))));
    assert!(!applied(at(Some("2026-09-29T09:05:00.000Z"))));
    assert!(!applied(at(None)));
    assert!(applied(at(Some("2026-09-29T09:06:00.000Z"))));
}
