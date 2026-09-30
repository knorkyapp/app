use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager};

/// Stable id so we can update the tray icon/tooltip later (see `set_running`).
const TRAY_ID: &str = "main-tray";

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

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(crate::identity::APP_NAME)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "quit" => app.exit(0),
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

fn show_main(app: &AppHandle) {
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
            let _ = tray.set_tooltip(Some(concat!(crate::identity::app_name!(), " — tracking")));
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
