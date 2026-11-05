//! How the desktop window starts: where it reopens, whether the system started
//! the app at sign-in, and which browser shortcuts the page ignores.

use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Runtime, WebviewWindow};
use tauri_plugin_prevent_default::Flags;
use tauri_plugin_window_state::{AppHandleExt, StateFlags, WindowExt};

/// The system starts the app with this when "Start when you sign in" is on. The
/// app then waits in the tray instead of opening its window at every sign-in.
const AUTOSTART_ARG: &str = "--autostart";

const MAIN_WINDOW: &str = "main";

/// What the window remembers. Not whether it was visible, or the app would
/// reopen hidden after being closed to the tray.
fn remembered() -> StateFlags {
    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED
}

pub fn window_state<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_window_state::Builder::default()
        .with_state_flags(remembered())
        .skip_initial_state(MAIN_WINDOW)
        .build()
}

/// Puts the window back where it was. Windows still counts a title bar in a
/// frameless window that was never shown, until its frame is worked out again.
/// Restored before that, the window comes back that much taller at every start.
pub fn restore_window(window: &WebviewWindow) {
    #[cfg(windows)]
    refresh_frame(window);
    if let Err(e) = window.restore_state(remembered()) {
        log::warn!("window: could not restore its size and position: {e}");
    }
}

#[cfg(windows)]
fn refresh_frame(window: &WebviewWindow) {
    use winapi::um::winuser::{
        SetWindowPos, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
    };
    let Ok(hwnd) = window.hwnd() else { return };
    let flags = SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER;
    // SAFETY: the handle is this live window's, and with these flags the call
    // changes nothing but its frame.
    unsafe { SetWindowPos(hwnd.0 as _, std::ptr::null_mut(), 0, 0, 0, 0, flags) };
}

pub fn autostart<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_autostart::Builder::new()
        .arg(AUTOSTART_ARG)
        .build()
}

pub fn prevent_default<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_prevent_default::Builder::new()
        .with_flags(blocked_shortcuts(cfg!(debug_assertions)))
        .build()
}

/// Saves the window's place now. The plugin saves only when the app exits
/// normally, which an update's installer and a Windows shutdown skip.
pub fn remember_window(app: &AppHandle) {
    if let Err(e) = app.save_window_state(remembered()) {
        log::warn!("window: could not save its size and position: {e}");
    }
}

pub fn started_at_sign_in(mut args: impl Iterator<Item = String>) -> bool {
    args.any(|arg| arg == AUTOSTART_ARG)
}

/// The browser's shortcuts that make no sense in the app. `FOCUS_MOVE` stays
/// out: it would block Shift+Tab. So does `CONTEXT_MENU`, which also holds
/// copy and paste in a text field: `src/utils/contextMenu.ts` decides there. A
/// debug build keeps reload and the developer tools.
fn blocked_shortcuts(debug_build: bool) -> Flags {
    let always = Flags::FIND
        | Flags::CARET_BROWSING
        | Flags::DOWNLOADS
        | Flags::SOURCE
        | Flags::OPEN
        | Flags::PRINT;
    if debug_build {
        always
    } else {
        always | Flags::RELOAD | Flags::DEV_TOOLS
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> impl Iterator<Item = String> {
        list.iter()
            .map(|s| s.to_string())
            .collect::<Vec<_>>()
            .into_iter()
    }

    #[test]
    fn only_the_autostart_argument_means_the_app_started_at_sign_in() {
        assert!(!started_at_sign_in(args(&["app.exe"])));
        assert!(started_at_sign_in(args(&["app.exe", "--autostart"])));
        assert!(!started_at_sign_in(args(&["app.exe", "--other"])));
    }

    #[test]
    fn the_window_never_remembers_being_hidden() {
        assert!(!remembered().contains(StateFlags::VISIBLE));
        assert!(remembered().contains(StateFlags::SIZE | StateFlags::POSITION));
    }

    #[test]
    fn a_release_build_blocks_reload_and_print() {
        let flags = blocked_shortcuts(false);
        assert!(flags.contains(Flags::RELOAD | Flags::PRINT | Flags::DEV_TOOLS));
    }

    #[test]
    fn a_debug_build_keeps_reload_and_the_developer_tools() {
        let flags = blocked_shortcuts(true);
        assert!(!flags.intersects(Flags::RELOAD | Flags::DEV_TOOLS));
        assert!(flags.contains(Flags::PRINT));
    }

    #[test]
    fn shift_tab_and_copy_and_paste_are_never_blocked() {
        for debug_build in [true, false] {
            let flags = blocked_shortcuts(debug_build);
            assert!(!flags.intersects(Flags::FOCUS_MOVE | Flags::CONTEXT_MENU));
        }
    }
}
