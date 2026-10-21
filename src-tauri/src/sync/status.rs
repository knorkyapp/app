//! The sync status the UI shows, computed from the SDK's status stream.
//!
//! Pure: everything here takes a [`StatusSnapshot`] (the SDK's own status has
//! private fields) and an explicit `now`, so every state is testable with a
//! pinned clock. The controller's watcher feeds it.

use std::time::{Duration, Instant};

use powersync::SyncStatusData;
use serde::Serialize;

/// How long an error that retrying does not cure may last before the status
/// says "stuck" and offers a resync.
pub const STUCK_AFTER: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SyncState {
    /// Signed out, or signed in without sync turned on.
    Off,
    Connecting,
    Online,
    /// The server cannot be reached. Changes are kept and upload later.
    Offline,
    /// The server refused this build's protocol: update the app.
    Paused,
    /// The sync server no longer accepts this sign-in. Waiting will not
    /// help and neither will a resync: the user has to sign in again.
    #[serde(rename = "signin")]
    SignIn,
    /// An error retrying does not cure has lasted [`STUCK_AFTER`].
    Stuck,
    /// Sync here was turned on by another account than the one signed in:
    /// not connected until the user chooses. The message names that account.
    Switched,
}

/// What the status indicator shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusView {
    pub state: SyncState,
    pub uploading: bool,
    pub downloading: bool,
    /// The newest `last_synced_at` across the sync streams, RFC 3339.
    pub last_synced_at: Option<String>,
    /// Changes waiting to upload.
    pub pending: i64,
    /// Refused changes the user has not dismissed.
    pub rejections: i64,
    pub message: Option<String>,
}

impl SyncStatusView {
    pub fn off() -> Self {
        status_view(&StatusSnapshot::default(), 0, 0, false, None)
    }
}

/// What waiting does for an error.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ErrorKind {
    /// The server could not be reached or answered `5xx`/`429`: that is
    /// "offline", not "stuck", however long it lasts.
    Transient,
    /// The sign-in was refused, after the one forced token refresh the API
    /// client already tried: only signing in again helps.
    #[serde(rename = "signin")]
    SignIn,
    /// Anything else. Lasting [`STUCK_AFTER`], it is "stuck".
    Persistent,
}

/// An error the SDK reports, sorted by what waiting does for it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncError {
    pub message: String,
    pub kind: ErrorKind,
}

impl SyncError {
    pub fn from_message(message: String) -> Self {
        let kind = classify(&message);
        Self { message, kind }
    }
}

/// Sorts an SDK error by its text. `PowerSyncError` exposes neither its
/// kind nor its source, so its `Display` is all there is:
///
/// - `HTTP error: …` / `IO error: …` — the request never got an answer;
/// - `Unexpected HTTP status code from PowerSync service: 503` — `5xx`/`429`;
/// - our connector's `ApiError::Retryable` ("the sync server could not be
///   reached": network, `5xx`, `429` from the knorky API) — transient;
/// - `ApiError::Unauthorized` (also what a missing session or configuration
///   becomes), the service refusing the credentials, or a `401`/`403` from
///   it — sign in again.
///
/// Anything else — a `400`, a checkpoint that fails to apply — does not go
/// away by waiting. The knorky texts are pinned by tests that build them from
/// `ApiError` itself.
fn classify(message: &str) -> ErrorKind {
    const STATUS: &str = "Unexpected HTTP status code from PowerSync service: ";
    const SIGN_IN: [&str; 2] = [
        "did not accept the sign-in", // ApiError::Unauthorized
        "did not accept credentials", // the PowerSync service
    ];
    if message.starts_with("HTTP error:") || message.starts_with("IO error:") {
        return ErrorKind::Transient;
    }
    if message.contains("could not be reached") {
        return ErrorKind::Transient;
    }
    if SIGN_IN.iter().any(|m| message.contains(m)) {
        return ErrorKind::SignIn;
    }
    match message
        .strip_prefix(STATUS)
        .and_then(|code| code.trim().parse::<u16>().ok())
    {
        Some(code) if code >= 500 || code == 429 => ErrorKind::Transient,
        Some(401 | 403) => ErrorKind::SignIn,
        _ => ErrorKind::Persistent,
    }
}

/// The parts of the SDK's `SyncStatusData` the view is computed from. Its
/// fields are private to the SDK, so this is what tests build states from.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct StatusSnapshot {
    /// The controller has asked the SDK to connect.
    pub active: bool,
    pub connected: bool,
    pub downloading: bool,
    pub uploading: bool,
    pub download_error: Option<SyncError>,
    /// Set on its own while uploads are wedged: the stream then still looks
    /// connected and healthy (see "Rejected changes" in docs/sync.md).
    pub upload_error: Option<SyncError>,
    pub last_synced_at: Option<String>,
}

impl StatusSnapshot {
    pub fn of(s: &SyncStatusData, active: bool) -> Self {
        let last_synced_at = s
            .streams()
            .filter_map(|stream| stream.subscription.last_synced_at())
            .max()
            .map(|at| {
                chrono::DateTime::<chrono::Utc>::from(at)
                    .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
            });
        Self {
            active,
            connected: s.is_connected(),
            downloading: s.is_downloading(),
            uploading: s.is_uploading(),
            download_error: s
                .download_error()
                .map(|e| SyncError::from_message(e.to_string())),
            upload_error: s
                .upload_error()
                .map(|e| SyncError::from_message(e.to_string())),
            last_synced_at,
        }
    }
}

const SIGN_IN_MESSAGE: &str = "sign out and sign in again to keep syncing";
const PAUSED_MESSAGE: &str = concat!(
    "this version of ",
    crate::identity::app_name!(),
    " and the sync server don't match — update ",
    crate::identity::app_name!(),
    ", or ask whoever runs the server to update it"
);

/// The status the UI shows. Pure: `persistent_error_for` is how long an error
/// retrying does not cure has been showing (see [`ErrorClock`]).
///
/// Precedence: paused, off, sign in, stuck, online, offline, connecting.
pub fn status_view(
    s: &StatusSnapshot,
    pending: i64,
    rejections: i64,
    paused: bool,
    persistent_error_for: Option<Duration>,
) -> SyncStatusView {
    let sign_in = [&s.download_error, &s.upload_error]
        .iter()
        .any(|e| e.as_ref().is_some_and(|e| e.kind == ErrorKind::SignIn));
    let stuck = persistent_error_for.is_some_and(|age| age >= STUCK_AFTER);
    let state = if paused {
        SyncState::Paused
    } else if !s.active {
        SyncState::Off
    } else if sign_in {
        SyncState::SignIn
    } else if stuck {
        SyncState::Stuck
    } else if s.connected {
        SyncState::Online
    } else if s.download_error.is_some() {
        SyncState::Offline
    } else {
        SyncState::Connecting
    };
    let message = match state {
        SyncState::Paused => Some(PAUSED_MESSAGE.to_string()),
        SyncState::Off => None,
        SyncState::SignIn => Some(SIGN_IN_MESSAGE.to_string()),
        _ => s
            .download_error
            .as_ref()
            .or(s.upload_error.as_ref())
            .map(|e| e.message.clone()),
    };
    SyncStatusView {
        state,
        uploading: s.active && s.uploading,
        downloading: s.active && s.downloading,
        last_synced_at: s.last_synced_at.clone(),
        pending,
        rejections,
        message,
    }
}

/// When each kind of persistent error first appeared, so "stuck" can wait
/// for [`STUCK_AFTER`].
///
/// Downloads: a transient error, or none, resets the clock.
///
/// Uploads cannot be judged by `upload_error` alone: the SDK starts every
/// status revision with the upload state reset and marks each retry as
/// uploading, so a wedged queue shows its error only between attempts. For
/// uploads the clock resets only on progress — the queue shrinking, or
/// empty — or on a transient error (offline is not stuck).
#[derive(Debug, Default)]
pub struct ErrorClock {
    download: Option<Instant>,
    upload: Option<Instant>,
    /// The persistent upload error that started `upload`, shown while the
    /// SDK is between two attempts.
    upload_error: Option<SyncError>,
    last_pending: Option<i64>,
}

impl ErrorClock {
    /// How long the older of the two persistent errors has been showing.
    pub fn observe(&mut self, s: &StatusSnapshot, pending: i64, now: Instant) -> Option<Duration> {
        let download = match &s.download_error {
            Some(e) if e.kind != ErrorKind::Transient => {
                Some(age(*self.download.get_or_insert(now), now))
            }
            _ => {
                self.download = None;
                None
            }
        };
        let upload = self.observe_upload(s.upload_error.as_ref(), pending, now);
        download.max(upload)
    }

    fn observe_upload(
        &mut self,
        error: Option<&SyncError>,
        pending: i64,
        now: Instant,
    ) -> Option<Duration> {
        let progressed = pending == 0 || self.last_pending.is_some_and(|before| pending < before);
        self.last_pending = Some(pending);
        if progressed {
            self.upload = None;
        }
        match error {
            Some(e) if e.kind == ErrorKind::Transient => self.upload = None,
            Some(e) => {
                self.upload.get_or_insert(now);
                self.upload_error = Some(e.clone());
            }
            None => {}
        }
        if self.upload.is_none() {
            self.upload_error = None;
        }
        self.upload.map(|since| age(since, now))
    }

    /// The upload error the clock is counting, while the SDK shows none.
    pub fn wedged_upload(&self) -> Option<&SyncError> {
        self.upload_error.as_ref()
    }
}

fn age(since: Instant, now: Instant) -> Duration {
    now.saturating_duration_since(since)
}

/// The watcher's memory between two SDK updates.
#[derive(Debug, Default)]
pub struct StatusTracker {
    errors: ErrorClock,
    last_synced_at: Option<String>,
    /// The snapshot the last view was computed from, the wedged upload
    /// error included: what the sync details show.
    shown: StatusSnapshot,
}

impl StatusTracker {
    /// Starts from what the database already reports, so a relaunch does not
    /// announce the last sync as news.
    pub fn new(last_synced_at: Option<String>) -> Self {
        Self {
            errors: ErrorClock::default(),
            last_synced_at,
            shown: StatusSnapshot::default(),
        }
    }

    /// The snapshot the last view was computed from.
    pub fn shown(&self) -> &StatusSnapshot {
        &self.shown
    }

    /// The view for `s`, and whether new changes have been applied since the
    /// last step.
    pub fn step(
        &mut self,
        s: &StatusSnapshot,
        pending: i64,
        rejections: i64,
        paused: bool,
        now: Instant,
    ) -> (SyncStatusView, bool) {
        let age = self.errors.observe(s, pending, now);
        self.shown = match (&s.upload_error, self.errors.wedged_upload()) {
            // Between two attempts: keep saying what is wrong.
            (None, Some(wedged)) => StatusSnapshot {
                upload_error: Some(wedged.clone()),
                ..s.clone()
            },
            _ => s.clone(),
        };
        let view = status_view(&self.shown, pending, rejections, paused, age);
        let applied = s.last_synced_at.is_some() && s.last_synced_at != self.last_synced_at;
        if applied {
            self.last_synced_at = s.last_synced_at.clone();
        }
        (view, applied)
    }
}

#[cfg(test)]
#[path = "status_tests.rs"]
mod tests;
