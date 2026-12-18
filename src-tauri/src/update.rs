//! Updates from the public releases repo (`identity::UPDATE_ENDPOINT`).
//!
//! The window asks for a check (`update_check`) at launch, every hour and
//! when it comes back into view. A newer version is only announced
//! (`Available`); it is downloaded when the user asks, or at once when they
//! chose automatic downloads (`update_download`), and kept here until the
//! user restarts (`update_install`, after the window saved its notes) or
//! quits (`install_if_ready`, after the window saved its notes, from the
//! tray and the app menu). Every change of state is emitted as
//! `UPDATE_STATE_EVENT`.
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
    /// A newer version exists; nothing is downloaded yet.
    Available {
        version: String,
    },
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
    /// The update found, while `view` is `Available` or `Downloading`.
    found: Option<Update>,
    /// The downloaded update, while `view` is `Ready`.
    pending: Option<(Update, Vec<u8>)>,
    /// A check or a download is running; set and read under the lock so two
    /// overlapping calls cannot both start one.
    busy: bool,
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

    /// Claims the right to run a check: only while nothing is downloading,
    /// ready or installing (an announced update may be checked again, a newer
    /// one may be out). Refused, with the current view, when a check or a
    /// download is already running. The claim ends when the guard is dropped,
    /// on every exit path.
    fn claim_check(&self) -> Result<Claim<'_>, UpdateView> {
        self.claim(|view| matches!(view, UpdateView::Idle | UpdateView::Available { .. }))
    }

    /// Claims the right to download the announced update.
    fn claim_download(&self) -> Result<Claim<'_>, UpdateView> {
        self.claim(|view| matches!(view, UpdateView::Available { .. }))
    }

    fn claim(&self, may: impl Fn(&UpdateView) -> bool) -> Result<Claim<'_>, UpdateView> {
        let mut inner = self.0.lock().unwrap();
        if inner.busy || !may(&inner.view) {
            return Err(inner.view.clone());
        }
        inner.busy = true;
        Ok(Claim(self))
    }

    /// A check's answer: a newer version is announced, or (none found) an
    /// earlier announcement is withdrawn.
    fn found(&self, update: Option<Update>) {
        let mut inner = self.0.lock().unwrap();
        inner.view = match &update {
            Some(update) => UpdateView::Available {
                version: update.version.clone(),
            },
            None => UpdateView::Idle,
        };
        inner.found = update;
    }

    /// The announced update, for its download; the view says `Downloading`.
    fn start_download(&self) -> Option<Update> {
        let mut inner = self.0.lock().unwrap();
        let update = inner.found.clone()?;
        inner.view = UpdateView::Downloading {
            version: update.version.clone(),
        };
        Some(update)
    }

    fn finish_download(&self, update: Update, bytes: Vec<u8>) {
        let mut inner = self.0.lock().unwrap();
        inner.view = UpdateView::Ready {
            version: update.version.clone(),
        };
        inner.found = None;
        inner.pending = Some((update, bytes));
    }

    /// A failed download goes back to announcing the update, so it can be
    /// tried again; it never replaces a `Ready` update (or an install under
    /// way). Returns whether it did.
    fn abandon_download(&self) -> bool {
        let mut inner = self.0.lock().unwrap();
        if let UpdateView::Downloading { version } = &inner.view {
            inner.view = UpdateView::Available {
                version: version.clone(),
            };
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

/// Held while a check or a download runs; releases the claim on drop.
struct Claim<'a>(&'a UpdateState);

impl Drop for Claim<'_> {
    fn drop(&mut self) {
        self.0 .0.lock().unwrap().busy = false;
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
    state.found(update);
    state.tell_window(&app);
    Ok(state.view())
}

/// Downloads the announced update; the plugin checks its signature against
/// `plugins.updater.pubkey`. A call while nothing is announced, or while a
/// check or download runs, returns the current view.
#[tauri::command]
pub async fn update_download(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<UpdateView, String> {
    if !updates_enabled() {
        return Err("updates are off in a development build".into());
    }
    let _claim = match state.claim_download() {
        Ok(claim) => claim,
        Err(view) => return Ok(view),
    };
    let Some(update) = state.start_download() else {
        return Err("no update to download".into());
    };
    state.tell_window(&app);
    match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => {
            state.finish_download(update, bytes);
            state.tell_window(&app);
            Ok(state.view())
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
    #[cfg(desktop)]
    crate::startup::remember_window(app);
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
        // back to announcing it, so the download can be tried again
        assert_eq!(
            state.view(),
            UpdateView::Available {
                version: "0.3.0".into()
            }
        );
    }

    #[test]
    fn an_announced_update_may_be_checked_again_and_downloaded() {
        let state = UpdateState::default();
        // nothing announced: nothing to download
        assert_eq!(state.claim_download().err(), Some(UpdateView::Idle));
        let available = UpdateView::Available {
            version: "0.2.0".into(),
        };
        state.replace(available.clone());
        drop(state.claim_check().expect("a newer release may be out"));
        let claim = state
            .claim_download()
            .expect("the announced update downloads");
        // one thing at a time: no check and no second download meanwhile
        assert_eq!(state.claim_check().err(), Some(available.clone()));
        assert_eq!(state.claim_download().err(), Some(available));
        drop(claim);
        assert!(state.claim_download().is_ok());
    }

    #[test]
    fn an_available_update_serializes_as_the_window_expects() {
        let json = serde_json::to_value(UpdateView::Available {
            version: "0.2.0".into(),
        })
        .unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "state": "available", "version": "0.2.0" })
        );
    }

    #[test]
    fn a_debug_build_never_updates() {
        // `cargo test` builds with debug assertions, like `tauri dev`
        assert!(!updates_enabled());
    }
}
