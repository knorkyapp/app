//! Updates from the public releases repo (`identity::UPDATE_ENDPOINT`).
//!
//! The window asks for a check (`update_check`) at launch and every few
//! hours; a newer version is downloaded at once and kept here until the user
//! restarts (`update_install`) or quits (`install_if_ready`, from the tray and
//! the app menu). Every change of state is emitted as `UPDATE_STATE_EVENT`.
//!
//! Just before installing, a marker file records the time: the next launch
//! takes it (`take_update_marker`) and does not mistake the install's
//! downtime for "the app was closed while a timer ran".
//!
//! Debug builds never check: a `tauri dev` app would otherwise install the
//! published release over itself.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::identity::{UPDATE_ENDPOINT, UPDATE_STATE_EVENT};

const MARKER_FILE: &str = "update-marker";

/// Bounds the check and the installer download (reqwest applies it to the
/// whole request): a stalled connection must end in an error, not leave the
/// state at `Downloading` forever and block every later check.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10 * 60);

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum UpdateView {
    #[default]
    Idle,
    Downloading {
        version: String,
    },
    Ready {
        version: String,
    },
    Installing,
}

#[derive(Default)]
struct Inner {
    view: UpdateView,
    /// The downloaded update, while `view` is `Ready`.
    pending: Option<(Update, Vec<u8>)>,
    /// A check (and its download) is running; set and read under the lock so
    /// two overlapping `update_check` calls cannot both start one.
    checking: bool,
}

#[derive(Default)]
pub struct UpdateState(Mutex<Inner>);

impl UpdateState {
    pub fn view(&self) -> UpdateView {
        self.0.lock().unwrap().view.clone()
    }

    /// Sets the view without telling the window; `publish` also tells it.
    fn replace(&self, view: UpdateView) {
        self.0.lock().unwrap().view = view;
    }

    fn publish(&self, app: &AppHandle, view: UpdateView) {
        self.replace(view);
        self.tell_window(app);
    }

    fn tell_window(&self, app: &AppHandle) {
        if let Err(e) = app.emit(UPDATE_STATE_EVENT, self.view()) {
            log::warn!("update: could not tell the window: {e}");
        }
    }

    /// Claims the right to run a check. Refused, with the current view, when
    /// one is already running or an update is downloading, ready or installing.
    /// The claim ends when the guard is dropped, on every exit path.
    fn claim_check(&self) -> Result<CheckClaim<'_>, UpdateView> {
        let mut inner = self.0.lock().unwrap();
        if inner.checking || inner.view != UpdateView::Idle {
            return Err(inner.view.clone());
        }
        inner.checking = true;
        Ok(CheckClaim(self))
    }

    /// A failed download goes back to idle, but never replaces a `Ready`
    /// update (or an install under way). Returns whether it did.
    fn abandon_download(&self) -> bool {
        let mut inner = self.0.lock().unwrap();
        if matches!(inner.view, UpdateView::Downloading { .. }) {
            inner.view = UpdateView::Idle;
            true
        } else {
            false
        }
    }

    pub fn is_ready(&self) -> bool {
        matches!(self.view(), UpdateView::Ready { .. })
    }

    fn take_pending(&self) -> Option<(Update, Vec<u8>)> {
        self.0.lock().unwrap().pending.take()
    }
}

/// Held while a check runs; releases the claim on drop.
struct CheckClaim<'a>(&'a UpdateState);

impl Drop for CheckClaim<'_> {
    fn drop(&mut self) {
        self.0 .0.lock().unwrap().checking = false;
    }
}

fn updates_enabled() -> bool {
    !cfg!(debug_assertions)
}

fn marker_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn write_marker_in(dir: &Path, iso: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(MARKER_FILE), iso)
}

fn take_marker_in(dir: &Path) -> Option<String> {
    let path = dir.join(MARKER_FILE);
    let text = std::fs::read_to_string(&path).ok()?;
    if let Err(e) = std::fs::remove_file(&path) {
        log::warn!("update: could not remove the marker: {e}");
    }
    Some(text.trim().to_string())
}

/// Removes the marker of an install that did not happen, so a close in the
/// next ten minutes still asks about the gap.
fn discard_marker_in(dir: &Path) {
    if let Err(e) = std::fs::remove_file(dir.join(MARKER_FILE)) {
        log::warn!("update: could not remove the marker: {e}");
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    current_version: String,
    enabled: bool,
    view: UpdateView,
}

#[tauri::command]
pub fn update_status(app: AppHandle, state: State<'_, UpdateState>) -> UpdateStatus {
    UpdateStatus {
        current_version: app.package_info().version.to_string(),
        enabled: updates_enabled(),
        view: state.view(),
    }
}

#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<UpdateView, String> {
    if !updates_enabled() {
        return Err("updates are off in a development build".into());
    }
    let _claim = match state.claim_check() {
        Ok(claim) => claim,
        Err(view) => return Ok(view),
    };
    let endpoint = Url::parse(UPDATE_ENDPOINT).map_err(|e| e.to_string())?;
    let update = app
        .updater_builder()
        .timeout(REQUEST_TIMEOUT)
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    let Some(update) = update else {
        return Ok(UpdateView::Idle);
    };
    let version = update.version.clone();
    state.publish(
        &app,
        UpdateView::Downloading {
            version: version.clone(),
        },
    );
    // the plugin checks the signature against `plugins.updater.pubkey`
    match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => {
            state.0.lock().unwrap().pending = Some((update, bytes));
            let ready = UpdateView::Ready { version };
            state.publish(&app, ready.clone());
            Ok(ready)
        }
        Err(e) => {
            if state.abandon_download() {
                state.tell_window(&app);
            }
            Err(e.to_string())
        }
    }
}

/// Installs the downloaded update: writes the marker, then hands over to the
/// installer, which on Windows closes the app. With `relaunch` the new version
/// starts at once (Restart); without, the app just ends and the next launch is
/// the new version (Quit).
fn install(app: &AppHandle, relaunch: bool) -> Result<(), String> {
    let state = app.state::<UpdateState>();
    let Some((update, bytes)) = state.take_pending() else {
        return Err("no update is ready".into());
    };
    state.publish(app, UpdateView::Installing);
    let dir = marker_dir(app);
    let now = chrono::Utc::now().to_rfc3339();
    let wrote_marker = match dir
        .as_ref()
        .map_err(Clone::clone)
        .and_then(|dir| write_marker_in(dir, &now).map_err(|e| e.to_string()))
    {
        Ok(()) => true,
        Err(e) => {
            // without the marker the next launch may ask about the gap: worse, not wrong
            log::warn!("update: could not write the marker: {e}");
            false
        }
    };
    // only has an effect on Windows; elsewhere the app is restarted or exited below
    if let Err(e) = update.restart_after_install(relaunch).install(bytes) {
        if wrote_marker {
            if let Ok(dir) = &dir {
                discard_marker_in(dir);
            }
        }
        state.publish(app, UpdateView::Idle);
        return Err(e.to_string());
    }
    if relaunch {
        app.restart();
    } else {
        app.exit(0);
        Ok(())
    }
}

#[tauri::command]
pub fn update_install(app: AppHandle) -> Result<(), String> {
    install(&app, true)
}

/// For Quit: installs when an update is ready, without starting the new
/// version. Returns false when there was nothing to install or the install
/// failed, and the caller exits as usual.
pub fn install_if_ready(app: &AppHandle) -> bool {
    if !app.state::<UpdateState>().is_ready() {
        return false;
    }
    match install(app, false) {
        Ok(()) => true,
        Err(e) => {
            log::error!("update: install at quit failed: {e}");
            false
        }
    }
}

#[tauri::command]
pub fn take_update_marker(app: AppHandle) -> Option<String> {
    take_marker_in(&marker_dir(&app).ok()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fresh_state_is_idle_and_not_ready() {
        let state = UpdateState::default();
        assert_eq!(state.view(), UpdateView::Idle);
        assert!(!state.is_ready());
    }

    #[test]
    fn a_download_in_progress_or_finished_is_not_started_again() {
        let state = UpdateState::default();
        let downloading = UpdateView::Downloading {
            version: "0.2.0".into(),
        };
        state.replace(downloading.clone());
        assert_eq!(state.claim_check().err(), Some(downloading));
        let ready = UpdateView::Ready {
            version: "0.2.0".into(),
        };
        state.replace(ready.clone());
        assert_eq!(state.claim_check().err(), Some(ready));
        assert!(state.is_ready());
        state.replace(UpdateView::Installing);
        assert_eq!(state.claim_check().err(), Some(UpdateView::Installing));
        assert!(!state.is_ready());
    }

    #[test]
    fn the_view_serializes_as_the_window_expects() {
        let json = serde_json::to_value(UpdateView::Ready {
            version: "0.2.0".into(),
        })
        .unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "state": "ready", "version": "0.2.0" })
        );
        let json = serde_json::to_value(UpdateView::Idle).unwrap();
        assert_eq!(json, serde_json::json!({ "state": "idle" }));
    }

    #[test]
    fn the_downloading_and_installing_views_serialize_as_the_window_expects() {
        let json = serde_json::to_value(UpdateView::Downloading {
            version: "0.2.0".into(),
        })
        .unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "state": "downloading", "version": "0.2.0" })
        );
        let json = serde_json::to_value(UpdateView::Installing).unwrap();
        assert_eq!(json, serde_json::json!({ "state": "installing" }));
    }

    #[test]
    fn the_status_serializes_with_camel_case_keys() {
        let json = serde_json::to_value(UpdateStatus {
            current_version: "0.1.0".into(),
            enabled: true,
            view: UpdateView::Idle,
        })
        .unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "currentVersion": "0.1.0",
                "enabled": true,
                "view": { "state": "idle" }
            })
        );
    }

    #[test]
    fn a_discarded_marker_is_not_taken_at_the_next_launch() {
        let dir = tempfile::tempdir().unwrap();
        write_marker_in(dir.path(), "2026-10-19T12:00:00+00:00").unwrap();
        discard_marker_in(dir.path());
        assert_eq!(take_marker_in(dir.path()), None);
        // nothing to remove is not an error
        discard_marker_in(dir.path());
    }

    #[test]
    fn the_marker_is_taken_once() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(take_marker_in(dir.path()), None);
        write_marker_in(dir.path(), "2026-10-19T12:00:00+00:00").unwrap();
        assert_eq!(
            take_marker_in(dir.path()).as_deref(),
            Some("2026-10-19T12:00:00+00:00")
        );
        assert_eq!(take_marker_in(dir.path()), None);
    }

    #[test]
    fn a_check_is_claimed_once_until_released() {
        let state = UpdateState::default();
        let claim = state.claim_check().expect("first claim");
        assert_eq!(state.claim_check().err(), Some(UpdateView::Idle));
        drop(claim);
        assert!(state.claim_check().is_ok());
    }

    #[test]
    fn no_check_is_claimed_while_an_update_is_downloading_or_ready() {
        let state = UpdateState::default();
        let ready = UpdateView::Ready {
            version: "0.2.0".into(),
        };
        state.replace(ready.clone());
        assert_eq!(state.claim_check().err(), Some(ready));
    }

    #[test]
    fn a_failed_download_never_replaces_a_ready_update() {
        let state = UpdateState::default();
        let ready = UpdateView::Ready {
            version: "0.2.0".into(),
        };
        state.replace(ready.clone());
        assert!(!state.abandon_download());
        assert_eq!(state.view(), ready);
        state.replace(UpdateView::Downloading {
            version: "0.3.0".into(),
        });
        assert!(state.abandon_download());
        assert_eq!(state.view(), UpdateView::Idle);
    }

    #[test]
    fn a_debug_build_never_updates() {
        // `cargo test` builds with debug assertions, like `tauri dev`
        assert!(!updates_enabled());
    }
}
