//! Windows taskbar **thumbnail toolbar** — a start/stop button shown under the
//! taskbar thumbnail when the user hovers the app icon (like a music player).
//!
//! Tauri has no API for this, so it's raw Win32: `ITaskbarList3` (COM) to add/update
//! the button, plus a window subclass to receive `WM_COMMAND`/`THBN_CLICKED` clicks.
//! Everything runs on the UI thread (the window proc / setup), where COM is STA.
#![cfg(target_os = "windows")]

use std::ptr::{copy_nonoverlapping, null_mut};

use tauri::{Emitter, Manager, WebviewWindow};
use winapi::ctypes::c_void;
use winapi::shared::guiddef::GUID;
use winapi::shared::minwindef::{DWORD, LPARAM, LRESULT, TRUE, UINT, WPARAM};
use winapi::shared::windef::{HBITMAP, HICON, HWND};
use winapi::um::combaseapi::CoCreateInstance;
use winapi::um::commctrl::{DefSubclassProc, SetWindowSubclass};
use winapi::um::shobjidl_core::{ITaskbarList3, THUMBBUTTON};
use winapi::um::wingdi::{
    CreateBitmap, CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
    DIB_RGB_COLORS,
};
use winapi::um::winuser::{
    CreateIconIndirect, PostMessageW, RegisterWindowMessageW, ICONINFO, WM_APP, WM_COMMAND,
};
use winapi::Interface;

const CLSID_TASKBARLIST: GUID = GUID {
    Data1: 0x56FD_F344,
    Data2: 0xFD6D,
    Data3: 0x11D0,
    Data4: [0x95, 0x8A, 0x00, 0x60, 0x97, 0xC9, 0xA0, 0x90],
};

const CLSCTX_INPROC_SERVER: DWORD = 0x1;

// THUMBBUTTON mask/flag/notification constants (from shobjidl_core.h).
const THB_ICON: u32 = 0x2;
const THB_TOOLTIP: u32 = 0x4;
const THB_FLAGS: u32 = 0x8;
const THBF_ENABLED: u32 = 0x0;
const THBN_CLICKED: u16 = 0x1800;

const BTN_ID: u32 = 1001;
/// Custom message the frontend posts (via `post_update`) to swap the icon play<->pause.
pub const WM_THUMB_UPDATE: u32 = WM_APP + 0x42;

/// UI-thread-only state stored as the subclass refdata (never moved across threads).
struct State {
    app: tauri::AppHandle,
    hwnd: HWND,
    taskbar: *mut ITaskbarList3,
    play: HICON,
    /// Shown while running: this button toggles the whole running set and keeps it
    /// for a one-press resume, so it is a pause, not a stop.
    pause: HICON,
    added: bool,
    /// The last state the frontend sent, so a new button starts in it.
    running: bool,
    taskbar_created_msg: u32,
}

/// Emitted to the frontend when Windows created the taskbar button again
/// (the window was shown after hiding to the tray, or Explorer restarted).
/// A new button has neither the buttons nor the overlay icon of the old one.
pub const TASKBAR_BUTTON_CREATED: &str = "taskbar-button-created";

/// Install the thumbnail-toolbar support on the given window. Call once, on the UI thread.
pub fn setup(window: &WebviewWindow) {
    let raw = match window.hwnd() {
        Ok(h) => h.0,
        Err(_) => return,
    };
    let hwnd = raw as HWND;
    let app = window.app_handle().clone();

    let (play, pause) = unsafe { (create_glyph_icon(true), create_glyph_icon(false)) };
    let taskbar_created_msg =
        unsafe { RegisterWindowMessageW(wide("TaskbarButtonCreated").as_ptr()) };

    let state = Box::new(State {
        app,
        hwnd,
        taskbar: null_mut(),
        play,
        pause,
        added: false,
        running: false,
        taskbar_created_msg,
    });
    let refdata = Box::into_raw(state) as usize;
    unsafe {
        SetWindowSubclass(hwnd, Some(subclass_proc), 1, refdata);
    }
}

/// Posted from a Tauri command (any thread) to update the button icon; handled on the UI thread.
pub fn post_update(window: &WebviewWindow, running: bool) {
    if let Ok(h) = window.hwnd() {
        unsafe {
            PostMessageW(h.0 as HWND, WM_THUMB_UPDATE, running as WPARAM, 0);
        }
    }
}

unsafe extern "system" fn subclass_proc(
    hwnd: HWND,
    msg: UINT,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    refdata: usize,
) -> LRESULT {
    let state = &mut *(refdata as *mut State);

    if msg == state.taskbar_created_msg {
        // the old button's toolbar went with it
        state.added = false;
        let running = state.running;
        update_buttons(state, running);
        let _ = state.app.emit(TASKBAR_BUTTON_CREATED, ());
        return 0;
    }
    if msg == WM_THUMB_UPDATE {
        update_buttons(state, wparam != 0);
        return 0;
    }
    if msg == WM_COMMAND {
        let w = wparam as u32;
        let notif = (w >> 16) as u16;
        let id = w & 0xFFFF;
        if notif == THBN_CLICKED && id == BTN_ID {
            let _ = state.app.emit("thumbbar-toggle", ());
            return 0;
        }
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}

unsafe fn ensure_taskbar(state: &mut State) -> bool {
    if state.taskbar.is_null() {
        let mut ptr: *mut c_void = null_mut();
        let hr = CoCreateInstance(
            &CLSID_TASKBARLIST,
            null_mut(),
            CLSCTX_INPROC_SERVER,
            &ITaskbarList3::uuidof(),
            &mut ptr,
        );
        if hr < 0 || ptr.is_null() {
            return false;
        }
        let tb = ptr as *mut ITaskbarList3;
        (*tb).HrInit();
        state.taskbar = tb;
    }
    true
}

unsafe fn make_button(icon: HICON, tip: &str) -> THUMBBUTTON {
    let mut btn: THUMBBUTTON = std::mem::zeroed();
    btn.dwMask = THB_ICON | THB_TOOLTIP | THB_FLAGS;
    btn.iId = BTN_ID;
    btn.hIcon = icon;
    btn.dwFlags = THBF_ENABLED;
    let w: Vec<u16> = tip.encode_utf16().take(259).collect();
    for (i, &c) in w.iter().enumerate() {
        btn.szTip[i] = c;
    }
    btn.szTip[w.len()] = 0;
    btn
}

unsafe fn add_buttons(state: &mut State) {
    if state.added || !ensure_taskbar(state) {
        return;
    }
    let mut btn = make_button(state.play, "Start last task");
    let hr = (*state.taskbar).ThumbBarAddButtons(state.hwnd, 1, &mut btn);
    if hr >= 0 {
        state.added = true;
    }
}

unsafe fn update_buttons(state: &mut State, running: bool) {
    state.running = running;
    if !state.added {
        add_buttons(state);
    }
    if state.taskbar.is_null() {
        return;
    }
    let icon = if running { state.pause } else { state.play };
    let tip = if running {
        "Pause timer"
    } else {
        "Start last task"
    };
    let mut btn = make_button(icon, tip);
    (*state.taskbar).ThumbBarUpdateButtons(state.hwnd, 1, &mut btn);
}

/// Build a 16x16 white play-triangle / pause-bars icon from raw BGRA (no asset files).
unsafe fn create_glyph_icon(play: bool) -> HICON {
    let size = 16i32;
    let buf = glyph_bgra(size, play);

    let mut bi: BITMAPINFO = std::mem::zeroed();
    bi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    bi.bmiHeader.biWidth = size;
    bi.bmiHeader.biHeight = -size; // top-down
    bi.bmiHeader.biPlanes = 1;
    bi.bmiHeader.biBitCount = 32;
    bi.bmiHeader.biCompression = BI_RGB;

    let mut bits: *mut c_void = null_mut();
    let hbm: HBITMAP = CreateDIBSection(null_mut(), &bi, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
    if !hbm.is_null() && !bits.is_null() {
        copy_nonoverlapping(buf.as_ptr(), bits as *mut u8, buf.len());
    }
    let mask: HBITMAP = CreateBitmap(size, size, 1, 1, std::ptr::null());

    let mut ii: ICONINFO = std::mem::zeroed();
    ii.fIcon = TRUE;
    ii.hbmMask = mask;
    ii.hbmColor = hbm;
    let hicon = CreateIconIndirect(&mut ii);

    DeleteObject(hbm as *mut c_void);
    DeleteObject(mask as *mut c_void);
    hicon
}

/// White glyph on transparent, BGRA, top-down.
fn glyph_bgra(size: i32, play: bool) -> Vec<u8> {
    let mut buf = vec![0u8; (size * size * 4) as usize];
    let mut put = |x: i32, y: i32| {
        if x >= 0 && x < size && y >= 0 && y < size {
            let i = ((y * size + x) * 4) as usize;
            buf[i] = 0xFF; // B
            buf[i + 1] = 0xFF; // G
            buf[i + 2] = 0xFF; // R
            buf[i + 3] = 0xFF; // A
        }
    };
    let pad = size / 4;
    if play {
        let top = pad;
        let bot = size - pad;
        let left = pad;
        let right = size - pad;
        let h = (bot - top).max(1);
        for y in top..bot {
            let t = (y - top) as f32 / h as f32; // 0..1
            let frac = 1.0 - (t - 0.5).abs() * 2.0; // 1 at middle, 0 at tips
            let x_end = left as f32 + (right - left) as f32 * frac;
            let mut x = left;
            while (x as f32) <= x_end {
                put(x, y);
                x += 1;
            }
        }
    } else {
        // two pause bars: 3px wide with a 2px gap, spanning the same box as the triangle
        let left = pad;
        let right = size - pad;
        for y in pad..(size - pad) {
            for x in left..(left + 3) {
                put(x, y);
            }
            for x in (right - 3)..right {
                put(x, y);
            }
        }
    }
    buf
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}
