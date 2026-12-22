use std::sync::{mpsc, Mutex};
use std::time::Duration;

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Emitter, Manager, Wry};

/// Stable id so we can update the tray icon/tooltip later (see `set_running`).
const TRAY_ID: &str = "main-tray";

/// The tray's words, in the window's language (`set_tray_labels`). English
/// until the window has sent them.
pub struct TrayText {
    show: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    tracking: Mutex<String>,
}

fn tracking_tooltip(tracking: &str) -> String {
    format!("{} — {tracking}", crate::identity::APP_NAME)
}

/// Sent to the window before quitting, so it saves the open notes first
/// (`src/notes/quitSave.ts`); it answers with `notes_saved_for_quit`.
const APP_QUIT_REQUESTED: &str = "app-quit-requested";
/// The longest a quit waits for that answer.
const QUIT_WAIT: Duration = Duration::from_secs(3);

/// A quit waiting for the window's answer, if one is.
#[derive(Default)]
pub struct QuitWait(Mutex<Option<mpsc::Sender<()>>>);

impl QuitWait {
    /// Starts a wait; `None` while another quit already waits.
    fn begin(&self) -> Option<mpsc::Receiver<()>> {
        let mut slot = self.0.lock().unwrap();
        if slot.is_some() {
            return None;
        }
        let (answer, answered) = mpsc::channel();
        *slot = Some(answer);
        Some(answered)
    }

    /// The window's answer ends the wait, if one runs.
    fn answer(&self) {
        if let Some(answer) = self.0.lock().unwrap().take() {
            let _ = answer.send(());
        }
    }

    fn end(&self) {
        self.0.lock().unwrap().take();
    }
}

/// Whether closing the window only hides it: the switch in Settings → General,
/// which the window keeps in the shared settings store. Unreadable counts as
/// on: a broken file never makes the app quit by surprise.
pub fn closes_to_tray(app: &AppHandle) -> bool {
    use tauri_plugin_store::StoreExt;
    match app.store("settings.json") {
        Ok(store) => stays_in_tray(store.get(crate::identity::setting_key!("closeToTray"))),
        Err(e) => {
            log::warn!("tray: could not read the settings, so the app keeps running: {e}");
            true
        }
    }
}

/// On until the user has switched it off.
fn stays_in_tray(stored: Option<serde_json::Value>) -> bool {
    stored.and_then(|v| v.as_bool()).unwrap_or(true)
}

/// Quit, from the tray, the settings or, when it does not go to the tray, the
/// window's X. The window saves its open notes first: it is asked, and the app
/// quits once it answers or after `QUIT_WAIT`, waiting on a thread of its own,
/// never on the event loop.
/// Without a window it quits at once.
pub fn quit(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return quit_now(app);
    };
    let wait = app.state::<QuitWait>();
    let Some(answered) = wait.begin() else {
        return; // a quit is already on its way
    };
    if let Err(e) = window.emit(APP_QUIT_REQUESTED, ()) {
        log::warn!("quit: could not ask the window to save: {e}");
        wait.end();
        return quit_now(app);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if answered.recv_timeout(QUIT_WAIT).is_err() {
            log::warn!("quit: the window did not answer in time; quitting anyway");
        }
        app.state::<QuitWait>().end();
        quit_now(&app);
    });
}

/// A downloaded update installs now (the installer closes the app);
/// otherwise the app exits.
fn quit_now(app: &AppHandle) {
    if !crate::update::install_if_ready(app) {
        app.exit(0);
    }
}

/// The window's answer to `APP_QUIT_REQUESTED`: its notes are saved.
#[tauri::command]
pub fn notes_saved_for_quit(wait: tauri::State<'_, QuitWait>) {
    wait.answer();
}

#[tauri::command]
pub fn set_tray_labels(
    state: tauri::State<'_, TrayText>,
    show: String,
    quit: String,
    tracking: String,
) -> Result<(), String> {
    state.show.set_text(show).map_err(|e| e.to_string())?;
    state.quit.set_text(quit).map_err(|e| e.to_string())?;
    *state.tracking.lock().unwrap() = tracking;
    Ok(())
}

/// Build the system-tray icon: left-click shows the window; the menu offers Show / Quit.
/// Combined with close-to-tray (see `lib.rs`), this keeps Knorky running in the background.
pub fn setup(app: &App) -> tauri::Result<()> {
    let show = MenuItem::with_id(
        app,
        "show",
        concat!("Show ", crate::identity::app_name!()),
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    app.manage(QuitWait::default());
    app.manage(TrayText {
        show: show.clone(),
        quit: quit.clone(),
        tracking: Mutex::new("tracking".into()),
    });

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(crate::identity::APP_NAME)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "quit" => self::quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Reflect the timer state on the tray: the webview-rendered indicator badge
/// composited onto the bottom-right of the app icon (plus tooltip) while running,
/// the plain icon when idle. `badge` is (rgba, size) for a square badge image.
pub fn set_running(app: &AppHandle, badge: Option<(Vec<u8>, u32)>) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return Ok(());
    };
    let Some(base) = app.default_window_icon().cloned() else {
        return Ok(());
    };
    match badge {
        Some((rgba, size)) if size > 0 && rgba.len() as u32 == size * size * 4 => {
            tray.set_icon(Some(composite_badge(&base, &rgba, size)))?;
            let tracking = app.state::<TrayText>().tracking.lock().unwrap().clone();
            let _ = tray.set_tooltip(Some(tracking_tooltip(&tracking)));
        }
        _ => {
            tray.set_icon(Some(base))?;
            let _ = tray.set_tooltip(Some(crate::identity::APP_NAME));
        }
    }
    Ok(())
}

/// Alpha-composite the square `badge` (nearest-neighbor scaled) onto the
/// bottom-right of the app icon.
fn composite_badge(base: &Image<'_>, badge: &[u8], bsize: u32) -> Image<'static> {
    let w = base.width();
    let h = base.height();
    let mut out = base.rgba().to_vec();
    // badge occupies ~58% of the icon, anchored bottom-right
    let region = (((w.min(h) as f32) * 0.58) as u32).max(1);
    let ox = w.saturating_sub(region);
    let oy = h.saturating_sub(region);
    for ty in 0..region {
        for tx in 0..region {
            let sx = (tx * bsize / region).min(bsize - 1);
            let sy = (ty * bsize / region).min(bsize - 1);
            let si = ((sy * bsize + sx) * 4) as usize;
            let a = badge[si + 3] as u32;
            if a == 0 {
                continue;
            }
            let di = (((oy + ty) * w + (ox + tx)) * 4) as usize;
            for c in 0..3 {
                let s = badge[si + c] as u32;
                let d = out[di + c] as u32;
                out[di + c] = ((s * a + d * (255 - a)) / 255) as u8;
            }
            out[di + 3] = 255;
        }
    }
    Image::new_owned(out, w, h)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_quit_waits_for_the_answer_and_only_one_waits() {
        let wait = QuitWait::default();
        let answered = wait.begin().expect("the first quit waits");
        assert!(wait.begin().is_none(), "a second quit does not wait again");
        wait.answer();
        assert!(answered.try_recv().is_ok());
        assert!(wait.begin().is_some(), "the answer ended the wait");
    }

    #[test]
    fn without_an_answer_the_wait_ends_by_time_and_a_late_answer_is_harmless() {
        let wait = QuitWait::default();
        let answered = wait.begin().unwrap();
        let waited = answered.recv_timeout(Duration::from_millis(20));
        assert!(waited.is_err());
        wait.end();
        wait.answer();
        assert!(wait.begin().is_some());
    }

    #[test]
    fn closing_keeps_the_app_running_until_switched_off() {
        assert!(stays_in_tray(None));
        assert!(stays_in_tray(Some(true.into())));
        assert!(stays_in_tray(Some("broken".into())));
        assert!(!stays_in_tray(Some(false.into())));
    }

    #[test]
    fn the_tooltip_names_the_app_and_what_it_does() {
        assert_eq!(
            tracking_tooltip("läuft"),
            format!("{} — läuft", crate::identity::APP_NAME)
        );
    }
}
