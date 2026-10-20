# Desktop Auto-Updates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Windows desktop app finds, downloads and (on the user's click or at quit) installs signed updates published by CI to `knorkyapp/knorky`, without ever disturbing a running timer.

**Architecture:** Rust owns the updater (`src-tauri/src/update.rs`, `tauri-plugin-updater`): it checks the endpoint built from the app identity, keeps a downloaded update in managed state, emits its state to the window, and installs from a command or from the tray's Quit. A Pinia store (`src/stores/update.ts`) mirrors that state, checks at launch and every 4 hours, and drives a status-bar item and a settings row. A marker file written just before installing lets the next launch skip the "app was closed" prompt. A tag-triggered GitHub workflow builds the NSIS installer on a hosted Windows runner and publishes a draft release with `latest.json` to the public repo.

**Tech Stack:** Tauri 2 (`tauri-plugin-updater` 2), Rust, Vue 3 + Pinia + vue-i18n, Vitest, GitHub Actions (`tauri-apps/tauri-action`), Node scripts (`.mjs`).

**Spec:** `docs/superpowers/specs/2026-10-19-desktop-auto-updates-design.md`

## Global Constraints

- Windows only; NSIS installer only (`--bundles nsis`). No macOS or Linux builds.
- Releases live in `knorkyapp/knorky`; the app looks at `https://github.com/knorkyapp/knorky/releases/latest/download/latest.json`.
- The app's name, slug or releases repo is never written literally in code: read it from `src/config/app-identity.json` (`crate::identity` in Rust, `src/config/app.ts` in TS, `require` of the JSON in scripts and workflows).
- Check at launch and every 4 hours (`4 * 60 * 60 * 1000` ms). Desktop only; the web app never checks.
- Development (debug) builds never check for or install updates.
- A failed background check shows nothing; it is logged with `createLogger('update')`. Never log a secret.
- Nothing restarts on its own. Ignored update installs when the user quits (tray Quit or the app menu's Quit).
- The update marker skips the app-closed prompt only when it is less than 10 minutes (600 s) old.
- Releases are published as drafts (`releaseDraft: true`); the owner publishes them.
- Secrets (on `knorkyapp/app`, already set): `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, `RELEASES_TOKEN`.
- Public key: `dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEExQUI1OUNCODBEMDQwOTcKUldTWFFOQ0F5MW1yb2JId1lQMUM2d1dScWhHSUNObVdZbSs1cXZSSFRuMVc5VmFrdXNJdVhsSUUK`
- All user-facing text in `src/i18n/index.ts`, English and German (German uses "du").
- Component blocks stay under the ESLint limits (template 150, script 200, style 150).
- Before reporting done: `pnpm test`, `pnpm lint`, `pnpm build`, and `cargo test` in `src-tauri`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; never a `Claude-Session:` line.
- Deviation from the spec, decided while planning: no `tauri-plugin-process`. On Windows the installer closes the app and starts the new version; Rust calls `app.restart()` after `install()` for the other platforms. The end-to-end check (Task 10) confirms the relaunch.

## Review Focus

1. **Offline or GitHub unreachable at launch** — nothing appears, no toast, the next check runs on schedule. Test: Task 4, "a failed background check shows nothing".
2. **A manual check while a download is running, or after one finished** — no second download; the current state is returned. Test: Task 2, `busy_view`.
3. **"Restart" clicked twice, or clicked while installing** — the second click does nothing. Test: Task 4 "install runs once", Task 6 "installing ignores clicks".
4. **A marker that is garbage, from the future, or old** — only a parseable marker 0–600 s old (allowing 60 s of clock jitter backwards) skips the prompt. Test: Task 5, `isFreshUpdateMarker`.
5. **A tag that does not match the version files** — CI stops before building. Test: Task 9, `tagError`.

---

### Task 1: The releases repo in the app identity

**Files:**

- Modify: `src/config/app-identity.json`
- Modify: `src-tauri/build.rs:20-28`
- Modify: `src-tauri/src/identity.rs` (constants + tests)

**Interfaces:**

- Produces: `crate::identity::UPDATE_ENDPOINT: &str`, `crate::identity::UPDATE_STATE_EVENT: &str` (`"<slug>://update-state"`).

- [ ] **Step 1: Add the field**

`src/config/app-identity.json`:

```json
{
  "name": "Knorky",
  "slug": "knorky",
  "releases": "knorkyapp/knorky"
}
```

- [ ] **Step 2: Write the failing tests** in `src-tauri/src/identity.rs`, inside `mod tests`:

```rust
    #[test]
    fn the_update_endpoint_is_built_from_the_releases_repo() {
        let identity: serde_json::Value =
            serde_json::from_str(include_str!("../../src/config/app-identity.json"))
                .expect("app-identity.json parses");
        let repo = identity["releases"].as_str().expect("`releases` is a string");
        assert_eq!(
            UPDATE_ENDPOINT,
            format!("https://github.com/{repo}/releases/latest/download/latest.json")
        );
        assert_eq!(UPDATE_STATE_EVENT, format!("{APP_SLUG}://update-state"));
    }
```

- [ ] **Step 3: Run it to verify it fails**

Run: `cd src-tauri && cargo test --lib identity::tests::the_update_endpoint`
Expected: FAIL to compile, `cannot find value UPDATE_ENDPOINT`.

- [ ] **Step 4: Compile the field in.** In `build.rs`, after the `APP_IDENTITY_SLUG_UPPER` line:

```rust
    println!("cargo:rustc-env=APP_IDENTITY_RELEASES={}", field("releases"));
```

In `identity.rs`, after `SYNC_APPLIED_EVENT`:

```rust
/// Where the updater looks for a newer version: the `latest.json` of the
/// newest published release in the public releases repo
/// (`releases` in app-identity.json). Drafts are invisible here.
pub const UPDATE_ENDPOINT: &str = concat!(
    "https://github.com/",
    env!("APP_IDENTITY_RELEASES"),
    "/releases/latest/download/latest.json"
);

/// The event `update.rs` emits on every change of the update's state;
/// `src/stores/update.ts` listens for the same name.
pub const UPDATE_STATE_EVENT: &str = concat!(env!("APP_IDENTITY_SLUG"), "://update-state");
```

- [ ] **Step 5: Run the identity tests**

Run: `cd src-tauri && cargo test --lib identity::tests`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add src/config/app-identity.json src-tauri/build.rs src-tauri/src/identity.rs
git commit -m "feat(update): releases repo and update endpoint in the app identity (#48)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The updater in Rust

**Files:**

- Modify: `src-tauri/Cargo.toml` (dependency)
- Modify: `src-tauri/tauri.conf.json` (`plugins.updater`)
- Create: `src-tauri/tauri.release.conf.json`
- Create: `src-tauri/src/update.rs`
- Modify: `src-tauri/src/lib.rs` (mod, plugin, manage, handlers)

**Interfaces:**

- Consumes: `crate::identity::{UPDATE_ENDPOINT, UPDATE_STATE_EVENT}`.
- Produces (commands, camelCase JSON):
  - `update_status() -> { currentVersion: string, enabled: boolean, view: UpdateView }`
  - `update_check() -> Result<UpdateView, string>`
  - `update_install() -> Result<(), string>`
  - `take_update_marker() -> Option<string>` (ISO time)
  - `UpdateView` JSON: `{ "state": "idle" } | { "state": "downloading", "version": "0.2.0" } | { "state": "ready", "version": "0.2.0" } | { "state": "installing" }`
- Produces (Rust): `crate::update::UpdateState` (managed), `crate::update::install_if_ready(app: &AppHandle) -> bool` for Task 3.

- [ ] **Step 1: Add the plugin**

`src-tauri/Cargo.toml`, after `tauri-plugin-opener = "2"`:

```toml
# Updates from the public releases repo; see src/update.rs.
tauri-plugin-updater = "2"
```

`src-tauri/tauri.conf.json`, a top-level `"plugins"` key after `"bundle"`:

```json
  "plugins": {
    "updater": {
      "pubkey": "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEExQUI1OUNCODBEMDQwOTcKUldTWFFOQ0F5MW1yb2JId1lQMUM2d1dScWhHSUNObVdZbSs1cXZSSFRuMVc5VmFrdXNJdVhsSUUK",
      "windows": { "installMode": "passive" }
    }
  }
```

`src-tauri/tauri.release.conf.json` (merged in by CI only, so a local `tauri build` needs no private key):

```json
{
  "bundle": {
    "createUpdaterArtifacts": true
  }
}
```

- [ ] **Step 2: Write the failing tests.** Create `src-tauri/src/update.rs` with only the tests first:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fresh_state_is_idle_and_not_busy() {
        let state = UpdateState::default();
        assert_eq!(state.view(), UpdateView::Idle);
        assert_eq!(state.busy_view(), None);
        assert!(!state.is_ready());
    }

    #[test]
    fn a_download_in_progress_or_finished_is_not_started_again() {
        let state = UpdateState::default();
        let downloading = UpdateView::Downloading { version: "0.2.0".into() };
        state.replace(downloading.clone());
        assert_eq!(state.busy_view(), Some(downloading));
        let ready = UpdateView::Ready { version: "0.2.0".into() };
        state.replace(ready.clone());
        assert_eq!(state.busy_view(), Some(ready));
        assert!(state.is_ready());
        state.replace(UpdateView::Installing);
        assert_eq!(state.busy_view(), Some(UpdateView::Installing));
        assert!(!state.is_ready());
    }

    #[test]
    fn the_view_serializes_as_the_window_expects() {
        let json = serde_json::to_value(UpdateView::Ready { version: "0.2.0".into() }).unwrap();
        assert_eq!(json, serde_json::json!({ "state": "ready", "version": "0.2.0" }));
        let json = serde_json::to_value(UpdateView::Idle).unwrap();
        assert_eq!(json, serde_json::json!({ "state": "idle" }));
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
    fn a_debug_build_never_updates() {
        // `cargo test` builds with debug assertions, like `tauri dev`
        assert!(!updates_enabled());
    }
}
```

Add `mod update;` to `src-tauri/src/lib.rs` after `mod tray;`.

- [ ] **Step 3: Run them to verify they fail**

Run: `cd src-tauri && cargo test --lib update::tests`
Expected: FAIL to compile, `cannot find type UpdateState`.

- [ ] **Step 4: Write the module** above the tests in `src-tauri/src/update.rs`:

```rust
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

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::identity::{UPDATE_ENDPOINT, UPDATE_STATE_EVENT};

const MARKER_FILE: &str = "update-marker";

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
        self.replace(view.clone());
        if let Err(e) = app.emit(UPDATE_STATE_EVENT, view) {
            log::warn!("update: could not tell the window: {e}");
        }
    }

    /// The view when a download is running, done or being installed: a check
    /// then has nothing to add and must not download a second time.
    fn busy_view(&self) -> Option<UpdateView> {
        match self.view() {
            UpdateView::Idle => None,
            view => Some(view),
        }
    }

    pub fn is_ready(&self) -> bool {
        matches!(self.view(), UpdateView::Ready { .. })
    }

    fn take_pending(&self) -> Option<(Update, Vec<u8>)> {
        self.0.lock().unwrap().pending.take()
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
    if let Some(view) = state.busy_view() {
        return Ok(view);
    }
    let endpoint = Url::parse(UPDATE_ENDPOINT).map_err(|e| e.to_string())?;
    let update = app
        .updater_builder()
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
    state.publish(&app, UpdateView::Downloading { version: version.clone() });
    // the plugin checks the signature against `plugins.updater.pubkey`
    match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => {
            state.0.lock().unwrap().pending = Some((update, bytes));
            let ready = UpdateView::Ready { version };
            state.publish(&app, ready.clone());
            Ok(ready)
        }
        Err(e) => {
            state.publish(&app, UpdateView::Idle);
            Err(e.to_string())
        }
    }
}

/// Installs the downloaded update: writes the marker, then hands over to the
/// installer, which on Windows closes the app and starts the new version.
fn install(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<UpdateState>();
    let Some((update, bytes)) = state.take_pending() else {
        return Err("no update is ready".into());
    };
    state.publish(app, UpdateView::Installing);
    let now = chrono::Utc::now().to_rfc3339();
    if let Err(e) = marker_dir(app).and_then(|dir| write_marker_in(&dir, &now).map_err(|e| e.to_string())) {
        // without the marker the next launch may ask about the gap: worse, not wrong
        log::warn!("update: could not write the marker: {e}");
    }
    if let Err(e) = update.install(bytes) {
        state.publish(app, UpdateView::Idle);
        return Err(e.to_string());
    }
    app.restart();
}

#[tauri::command]
pub fn update_install(app: AppHandle) -> Result<(), String> {
    install(&app)
}

/// For Quit: installs when an update is ready. Returns false when there was
/// nothing to install or the install failed, and the caller exits as usual.
pub fn install_if_ready(app: &AppHandle) -> bool {
    if !app.state::<UpdateState>().is_ready() {
        return false;
    }
    match install(app) {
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
```

Note: `install` ends in `app.restart()`, which never returns, so its `Ok(())` path is unreachable on success; the `Result` carries only failures.

- [ ] **Step 5: Wire it into the app.** In `src-tauri/src/lib.rs` `run()`, after `.plugin(tauri_plugin_opener::init())`:

```rust
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::UpdateState::default())
```

and in `generate_handler!`, after `commands::delete_backup_files,`:

```rust
            update::update_status,
            update::update_check,
            update::update_install,
            update::take_update_marker,
```

- [ ] **Step 6: Run the tests**

Run: `cd src-tauri && cargo test --lib update::tests`
Expected: PASS (5 tests). Then `cargo clippy --all-targets -- -D warnings` (the CI desktop job runs clippy): no warnings. If clippy flags the unreachable `Ok(())` in `install`, change `install`'s return type to `Result<std::convert::Infallible, String>` and `update_install`/`install_if_ready` to match on `Err` only.

- [ ] **Step 7: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json src-tauri/tauri.release.conf.json src-tauri/src/update.rs src-tauri/src/lib.rs
git commit -m "feat(update): check, download and install updates in Rust (#48)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Quit installs a ready update; the tray in the user's language

**Files:**

- Modify: `src-tauri/src/tray.rs`
- Modify: `src-tauri/src/commands.rs:8-12` (`quit_app`)
- Modify: `src-tauri/src/lib.rs` (handler)
- Modify: `src/i18n/index.ts` (`tray` block, EN + DE)
- Create: `src/composables/useTrayLabels.ts`, `src/composables/useTrayLabels.test.ts`
- Modify: `src/App.vue` (call `useTrayLabels()`)

**Interfaces:**

- Consumes: `crate::update::install_if_ready(&AppHandle) -> bool`.
- Produces: command `set_tray_labels(show: string, quit: string, tracking: string)`; `tray::quit(app: &AppHandle)`.

- [ ] **Step 1: Write the failing Rust test** at the end of `src-tauri/src/tray.rs`:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tooltip_names_the_app_and_what_it_does() {
        assert_eq!(
            tracking_tooltip("läuft"),
            format!("{} — läuft", crate::identity::APP_NAME)
        );
    }
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd src-tauri && cargo test --lib tray::tests`
Expected: FAIL to compile, `cannot find function tracking_tooltip`.

- [ ] **Step 3: Implement.** In `tray.rs`:

1. Add imports: `use std::sync::Mutex;` and `use tauri::Wry;`.
2. Add, after `TRAY_ID`:

```rust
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

/// Quit, from the tray or the app menu: a downloaded update installs now
/// (the installer closes the app); otherwise the app exits.
pub fn quit(app: &AppHandle) {
    if !crate::update::install_if_ready(app) {
        app.exit(0);
    }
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
```

3. In `setup`, change `"quit" => app.exit(0),` to `"quit" => quit(app),`, and after `let menu = Menu::with_items(app, &[&show, &quit])?;` add:

```rust
    app.manage(TrayText {
        show: show.clone(),
        quit: quit.clone(),
        tracking: Mutex::new("tracking".into()),
    });
```

4. In `set_running`, replace the running tooltip line with:

```rust
            let tracking = app.state::<TrayText>().tracking.lock().unwrap().clone();
            let _ = tray.set_tooltip(Some(tracking_tooltip(&tracking)));
```

In `commands.rs`, `quit_app` becomes:

```rust
/// Quit the whole app (bypasses close-to-tray) from the window menu. A
/// downloaded update installs first (`tray::quit`).
#[tauri::command]
pub fn quit_app(app: tauri::AppHandle) {
    crate::tray::quit(&app);
}
```

In `lib.rs` `generate_handler!`, add `tray::set_tray_labels,` after `commands::quit_app,`.

- [ ] **Step 4: Run the Rust tests**

Run: `cd src-tauri && cargo test --lib tray::tests`
Expected: PASS.

- [ ] **Step 5: Add the text** to `src/i18n/index.ts`. In `en`, after the `window` block:

```ts
  tray: {
    show: 'Show {app}',
    quit: 'Quit',
    /** the tray icon's tooltip while a timer runs: "<app> — tracking" */
    tracking: 'tracking',
  },
```

In `de`, after its `window` block:

```ts
  tray: {
    show: '{app} anzeigen',
    quit: 'Beenden',
    tracking: 'läuft',
  },
```

- [ ] **Step 6: Write the failing test** `src/composables/useTrayLabels.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { i18n } from '@/i18n'
import { APP_NAME } from '@/config/app'

const invoke = vi.fn(async () => undefined)
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))
let desktop = true
vi.mock('@/storage', () => ({ isTauri: () => desktop }))

import { useTrayLabels } from './useTrayLabels'

const Host = defineComponent({
  setup() {
    useTrayLabels()
    return () => null
  },
})

describe('useTrayLabels', () => {
  beforeEach(() => {
    invoke.mockClear()
    desktop = true
    i18n.global.locale.value = 'en'
  })

  it('sends the tray its words at launch and again when the language changes', async () => {
    mount(Host)
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenLastCalledWith('set_tray_labels', {
        show: `Show ${APP_NAME}`,
        quit: 'Quit',
        tracking: 'tracking',
      }),
    )
    i18n.global.locale.value = 'de'
    await nextTick()
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenLastCalledWith('set_tray_labels', {
        show: `${APP_NAME} anzeigen`,
        quit: 'Beenden',
        tracking: 'läuft',
      }),
    )
  })

  it('does nothing in the web app', async () => {
    desktop = false
    mount(Host)
    await nextTick()
    expect(invoke).not.toHaveBeenCalled()
  })
})
```

Check first how `i18n.global.locale` is typed in this repo (`legacy: false` → a ref; otherwise a string). If it is a string, assign `i18n.global.locale = 'de'` instead.

- [ ] **Step 7: Run it to verify it fails**

Run: `pnpm exec vitest run src/composables/useTrayLabels.test.ts`
Expected: FAIL, cannot resolve `./useTrayLabels`.

- [ ] **Step 8: Implement** `src/composables/useTrayLabels.ts`:

```ts
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTauri } from '@/storage'
import { APP_NAME } from '@/config/app'
import { createLogger } from '@/utils/log'

const log = createLogger('tray')

/**
 * Desktop only: the tray menu and its tooltip are drawn by Rust, which does
 * not know the user's language. The window sends the words at launch and on
 * every change of language.
 */
export function useTrayLabels(): void {
  const { t, locale } = useI18n()

  async function send(): Promise<void> {
    if (!isTauri()) return
    const { invoke } = await import('@tauri-apps/api/core')
    try {
      await invoke('set_tray_labels', {
        show: t('tray.show', { app: APP_NAME }),
        quit: t('tray.quit'),
        tracking: t('tray.tracking'),
      })
    } catch (e) {
      log.warn('could not send the tray its words', e)
    }
  }

  watch(locale, () => void send(), { immediate: true })
}
```

In `src/App.vue`, import it next to `useTrayIndicator` and call `useTrayLabels()` right after `useTrayIndicator()`.

- [ ] **Step 9: Run the tests**

Run: `pnpm exec vitest run src/composables/useTrayLabels.test.ts src/App.test.ts src/App.dbError.test.ts src/App.demo.test.ts`
Expected: PASS (the App tests run with `isTauri()` false, so no new command reaches their `invoke` mock).

- [ ] **Step 10: Commit**

```bash
git add src-tauri/src/tray.rs src-tauri/src/commands.rs src-tauri/src/lib.rs src/i18n/index.ts src/composables/useTrayLabels.ts src/composables/useTrayLabels.test.ts src/App.vue
git commit -m "feat(update): quit installs a ready update; the tray speaks the user's language (#48)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The update store

**Files:**

- Create: `src/stores/update.ts`, `src/stores/update.test.ts`
- Modify: `src/App.vue` (start it)

**Interfaces:**

- Consumes: commands from Task 2; event `` `${APP_SLUG}://update-state` ``.
- Produces: `useUpdateStore()` with
  - state: `view: UpdateView`, `currentVersion: string | null`, `enabled: boolean`, `checking: boolean`, `lastCheck: CheckResult | null`
  - actions: `start(): Promise<void>`, `check(manual?: boolean): Promise<void>`, `install(): Promise<void>`, `stop(): void`
  - types: `export type UpdateView = { state: 'idle' } | { state: 'downloading'; version: string } | { state: 'ready'; version: string } | { state: 'installing' }`; `export type CheckResult = { kind: 'upToDate' } | { kind: 'found' } | { kind: 'failed'; error: string } | { kind: 'off' }`
  - `export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000`

- [ ] **Step 1: Write the failing tests** `src/stores/update.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { APP_SLUG } from '@/config/app'

type Handler = (e: { payload: unknown }) => void
const handlers = new Map<string, Handler>()
const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, h: Handler) => {
    handlers.set(name, h)
    return () => handlers.delete(name)
  }),
}))
let desktop = true
vi.mock('@/storage', () => ({ isTauri: () => desktop }))

import { useUpdateStore, UPDATE_CHECK_INTERVAL_MS } from './update'

const READY = { state: 'ready', version: '0.2.0' }

function backend(over: Record<string, (args?: unknown) => unknown> = {}) {
  const calls: Record<string, (args?: unknown) => unknown> = {
    update_status: () => ({ currentVersion: '0.1.0', enabled: true, view: { state: 'idle' } }),
    update_check: () => ({ state: 'idle' }),
    update_install: () => undefined,
    ...over,
  }
  invoke.mockImplementation(async (cmd: string, args?: unknown) => {
    const call = calls[cmd]
    if (!call) throw new Error(`unexpected command ${cmd}`)
    return call(args)
  })
}

describe('update store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    invoke.mockReset()
    handlers.clear()
    desktop = true
  })
  afterEach(() => {
    useUpdateStore().stop()
    vi.useRealTimers()
  })

  it('never checks in the web app', async () => {
    desktop = false
    backend()
    await useUpdateStore().start()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('never checks in a development build', async () => {
    backend({
      update_status: () => ({ currentVersion: '0.1.0', enabled: false, view: { state: 'idle' } }),
    })
    await useUpdateStore().start()
    expect(invoke).not.toHaveBeenCalledWith('update_check')
  })

  it('checks at launch and every four hours', async () => {
    backend()
    await useUpdateStore().start()
    expect(invoke.mock.calls.filter(([c]) => c === 'update_check')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(invoke.mock.calls.filter(([c]) => c === 'update_check')).toHaveLength(2)
  })

  it('follows the state Rust reports', async () => {
    backend()
    const store = useUpdateStore()
    await store.start()
    handlers.get(`${APP_SLUG}://update-state`)!({ payload: READY })
    expect(store.view).toEqual(READY)
    expect(store.currentVersion).toBe('0.1.0')
  })

  it('a failed background check shows nothing', async () => {
    backend({
      update_check: () => {
        throw 'offline'
      },
    })
    const store = useUpdateStore()
    await store.start()
    expect(store.view).toEqual({ state: 'idle' })
    expect(store.lastCheck).toBeNull()
  })

  it('a failed manual check says why', async () => {
    backend({
      update_check: () => {
        throw 'offline'
      },
    })
    const store = useUpdateStore()
    await store.start()
    await store.check(true)
    expect(store.lastCheck).toEqual({ kind: 'failed', error: 'offline' })
  })

  it('a manual check with nothing new says up to date', async () => {
    backend()
    const store = useUpdateStore()
    await store.start()
    await store.check(true)
    expect(store.lastCheck).toEqual({ kind: 'upToDate' })
  })

  it('install runs once, however often it is asked', async () => {
    backend({ update_status: () => ({ currentVersion: '0.1.0', enabled: true, view: READY }) })
    const store = useUpdateStore()
    await store.start()
    await Promise.all([store.install(), store.install()])
    expect(invoke.mock.calls.filter(([c]) => c === 'update_install')).toHaveLength(1)
  })

  it('install does nothing unless an update is ready', async () => {
    backend()
    const store = useUpdateStore()
    await store.start()
    await store.install()
    expect(invoke).not.toHaveBeenCalledWith('update_install')
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm exec vitest run src/stores/update.test.ts`
Expected: FAIL, cannot resolve `./update`.

- [ ] **Step 3: Implement** `src/stores/update.ts`:

```ts
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { isTauri } from '@/storage'
import { APP_SLUG } from '@/config/app'
import { createLogger } from '@/utils/log'

const log = createLogger('update')

/** Mirrors `UpdateView` in src-tauri/src/update.rs. */
export type UpdateView =
  | { state: 'idle' }
  | { state: 'downloading'; version: string }
  | { state: 'ready'; version: string }
  | { state: 'installing' }

/** What the last manual check found, for the settings row. */
export type CheckResult =
  { kind: 'upToDate' } | { kind: 'found' } | { kind: 'failed'; error: string } | { kind: 'off' }

interface UpdateStatus {
  currentVersion: string
  enabled: boolean
  view: UpdateView
}

export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000

/**
 * The desktop app's updates. Rust checks, downloads and installs
 * (src-tauri/src/update.rs); this store asks it to check at launch and every
 * four hours, mirrors what it reports, and installs on the user's click. The
 * web app never checks: it gets the new version on reload.
 */
export const useUpdateStore = defineStore('update', () => {
  const view = ref<UpdateView>({ state: 'idle' })
  const currentVersion = ref<string | null>(null)
  const enabled = ref(false)
  const checking = ref(false)
  const lastCheck = ref<CheckResult | null>(null)
  let started = false
  let interval: ReturnType<typeof setInterval> | null = null
  let unlisten: (() => void) | null = null

  async function call<T>(cmd: string): Promise<T> {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<T>(cmd)
  }

  async function start(): Promise<void> {
    if (started || !isTauri()) return
    started = true
    const { listen } = await import('@tauri-apps/api/event')
    unlisten = await listen<UpdateView>(`${APP_SLUG}://update-state`, (e) => {
      view.value = e.payload
    })
    try {
      const status = await call<UpdateStatus>('update_status')
      currentVersion.value = status.currentVersion
      enabled.value = status.enabled
      view.value = status.view
    } catch (e) {
      log.error('could not read the update status', e)
      return
    }
    if (!enabled.value) return
    await check()
    interval = setInterval(() => void check(), UPDATE_CHECK_INTERVAL_MS)
  }

  /** `manual`: the user asked, so the result is shown, a failure too. */
  async function check(manual = false): Promise<void> {
    if (!isTauri()) return
    if (!enabled.value) {
      if (manual) lastCheck.value = { kind: 'off' }
      return
    }
    if (checking.value) return
    checking.value = true
    try {
      const found = await call<UpdateView>('update_check')
      view.value = found
      if (manual)
        lastCheck.value = found.state === 'idle' ? { kind: 'upToDate' } : { kind: 'found' }
    } catch (e) {
      log.warn('update check failed', e)
      if (manual) lastCheck.value = { kind: 'failed', error: String(e) }
    } finally {
      checking.value = false
    }
  }

  async function install(): Promise<void> {
    if (view.value.state !== 'ready') return
    view.value = { state: 'installing' }
    try {
      await call<void>('update_install')
    } catch (e) {
      log.error('could not install the update', e)
      view.value = { state: 'idle' }
    }
  }

  /** Tests only: ends the schedule and the listener. */
  function stop(): void {
    if (interval) clearInterval(interval)
    interval = null
    unlisten?.()
    unlisten = null
    started = false
  }

  return { view, currentVersion, enabled, checking, lastCheck, start, check, install, stop }
})
```

- [ ] **Step 4: Run the tests**

Run: `pnpm exec vitest run src/stores/update.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 5: Start it at launch.** In `src/App.vue`: `import { useUpdateStore } from '@/stores/update'`; `const updates = useUpdateStore()` next to the other stores; and as the last line of `onMounted`, after `await taskbar.listenForToggle()`:

```ts
// not awaited: a slow or failed check must not hold up anything else
void updates.start()
```

Run: `pnpm exec vitest run src/App.test.ts src/App.dbError.test.ts src/App.dbMoveResult.test.ts src/App.demo.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/stores/update.ts src/stores/update.test.ts src/App.vue
git commit -m "feat(update): store that checks at launch and every four hours (#48)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: No "app was closed" prompt after an update

**Files:**

- Create: `src/utils/updateMarker.ts`, `src/utils/updateMarker.test.ts`
- Modify: `src/composables/useTimePrompt.ts:64` (`checkClosedGap`)
- Modify: `src/composables/useTimePrompt.test.ts` (new describe)
- Modify: `src/App.vue:115`

**Interfaces:**

- Consumes: command `take_update_marker` (Task 2).
- Produces: `isFreshUpdateMarker(markerIso: string | null, now: number): boolean`; `tookFreshUpdateMarker(): Promise<boolean>`; `checkClosedGap(opts?: { afterUpdate?: boolean }): void`.

- [ ] **Step 1: Write the failing tests** `src/utils/updateMarker.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { isFreshUpdateMarker, UPDATE_MARKER_MAX_AGE_SECONDS } from './updateMarker'

const NOW = Date.parse('2026-10-19T12:00:00.000Z')
const ago = (s: number) => new Date(NOW - s * 1000).toISOString()

describe('isFreshUpdateMarker', () => {
  it('skips the prompt for an install that just happened', () => {
    expect(isFreshUpdateMarker(ago(30), NOW)).toBe(true)
    expect(isFreshUpdateMarker(ago(UPDATE_MARKER_MAX_AGE_SECONDS - 1), NOW)).toBe(true)
  })

  it('asks after an install ten minutes ago or longer', () => {
    expect(isFreshUpdateMarker(ago(UPDATE_MARKER_MAX_AGE_SECONDS), NOW)).toBe(false)
    expect(isFreshUpdateMarker(ago(3 * 3600), NOW)).toBe(false)
  })

  it('asks when there is no marker, or one it cannot read', () => {
    expect(isFreshUpdateMarker(null, NOW)).toBe(false)
    expect(isFreshUpdateMarker('', NOW)).toBe(false)
    expect(isFreshUpdateMarker('not a time', NOW)).toBe(false)
  })

  it('allows a clock set back by under a minute, not a marker from the future', () => {
    expect(isFreshUpdateMarker(ago(-30), NOW)).toBe(true)
    expect(isFreshUpdateMarker(ago(-3600), NOW)).toBe(false)
  })
})
```

Add to `src/composables/useTimePrompt.test.ts`, at the end of the file:

```ts
describe('useTimePrompt — after an update', () => {
  beforeEach(fresh)
  afterEach(() => vi.useRealTimers())

  it('asks nothing after an update restart, and the timer runs on', async () => {
    const taskId = await runningTask()
    at('2026-10-09T09:10:00.000Z')
    await useTimerStore().persistRunning()
    writeHeartbeat()
    at('2026-10-09T09:13:00.000Z') // three minutes of installing
    setActivePinia(createPinia())
    await useTasksStore().loadAll()
    const tp = useTimePrompt()
    await useTimerStore().init()

    tp.checkClosedGap({ afterUpdate: true })

    expect(tp.prompt.value).toBeNull()
    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm exec vitest run src/utils/updateMarker.test.ts src/composables/useTimePrompt.test.ts`
Expected: FAIL: `./updateMarker` does not resolve; the new useTimePrompt test fails because a prompt opens.

- [ ] **Step 3: Implement** `src/utils/updateMarker.ts`:

```ts
import { isTauri } from '@/storage'
import { clockNow } from '@/utils/clock'
import { createLogger } from '@/utils/log'

const log = createLogger('update')

/** An install longer ago than this was not this launch's restart. */
export const UPDATE_MARKER_MAX_AGE_SECONDS = 600
/** A clock set back a little during the restart still counts. */
const CLOCK_SLACK_SECONDS = 60

/** Whether the update marker (an ISO time) says this launch is an update's restart. */
export function isFreshUpdateMarker(markerIso: string | null, now: number): boolean {
  if (!markerIso) return false
  const at = Date.parse(markerIso)
  if (Number.isNaN(at)) return false
  const ageSeconds = (now - at) / 1000
  return ageSeconds >= -CLOCK_SLACK_SECONDS && ageSeconds < UPDATE_MARKER_MAX_AGE_SECONDS
}

/**
 * Desktop only: takes the marker Rust wrote just before installing an update
 * (it is deleted on reading) and says whether this launch is that restart.
 */
export async function tookFreshUpdateMarker(): Promise<boolean> {
  if (!isTauri()) return false
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return isFreshUpdateMarker(await invoke<string | null>('take_update_marker'), clockNow())
  } catch (e) {
    log.warn('could not read the update marker', e)
    return false
  }
}
```

In `src/composables/useTimePrompt.ts`, change `checkClosedGap`:

```ts
  /**
   * At launch, once the timers are loaded: was a timer here running while the
   * app was closed? Not after an update's restart (`afterUpdate`): the app was
   * only gone while it installed, and the timer counted on.
   */
  function checkClosedGap(opts: { afterUpdate?: boolean } = {}): void {
    if (opts.afterUpdate) return
    if (!timer.runningEntries.some(ownedByThisDevice)) return
```

(the rest of the function stays as it is).

In `src/App.vue`: `import { tookFreshUpdateMarker } from '@/utils/updateMarker'`, and replace `timePrompt.checkClosedGap()` with:

```ts
timePrompt.checkClosedGap({ afterUpdate: await tookFreshUpdateMarker() })
```

- [ ] **Step 4: Run the tests**

Run: `pnpm exec vitest run src/utils/updateMarker.test.ts src/composables/useTimePrompt.test.ts src/App.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/utils/updateMarker.ts src/utils/updateMarker.test.ts src/composables/useTimePrompt.ts src/composables/useTimePrompt.test.ts src/App.vue
git commit -m "feat(update): no app-closed prompt after an update's restart (#48)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: "Update ready" in the status bar

**Files:**

- Create: `src/components/UpdateIndicator.vue`, `src/components/UpdateIndicator.test.ts`
- Modify: `src/components/StatusBar.vue` (place it before `<SyncIndicator />`)
- Modify: `src/i18n/index.ts` (`update` block, EN + DE)
- Modify: `scripts/responsive/states.mjs` (audit state)

**Interfaces:**

- Consumes: `useUpdateStore()` (`view`, `install()`), `useIsPhone()`.

- [ ] **Step 1: Add the text.** In `en`, after the `tray` block:

```ts
  update: {
    ready: 'Update ready – Restart',
    /** the status-bar item on a phone-narrow window */
    readyShort: 'Restart',
    readyTitle: 'Version {version} is downloaded. Restart to install it; running timers carry on.',
    installing: 'Updating…',
    label: 'Updates',
    desc: 'The app looks for a new version at launch and every four hours and downloads it in the background. It installs when you restart or quit.',
    version: 'Version {version}',
    check: 'Check for updates',
    checking: 'Checking…',
    upToDate: 'Up to date',
    found: 'Downloading version {version}…',
    failed: 'Could not check for updates: {error}',
    off: 'Updates are off in a development build.',
    restart: 'Restart and update',
  },
```

In `de`, after its `tray` block:

```ts
  update: {
    ready: 'Update bereit – Neu starten',
    readyShort: 'Neu starten',
    readyTitle: 'Version {version} ist heruntergeladen. Starte neu, um sie zu installieren; laufende Timer laufen weiter.',
    installing: 'Wird aktualisiert…',
    label: 'Updates',
    desc: 'Die App sucht beim Start und alle vier Stunden nach einer neuen Version und lädt sie im Hintergrund. Installiert wird sie, wenn du neu startest oder die App beendest.',
    version: 'Version {version}',
    check: 'Nach Updates suchen',
    checking: 'Suche…',
    upToDate: 'Aktuell',
    found: 'Version {version} wird geladen…',
    failed: 'Suche nach Updates fehlgeschlagen: {error}',
    off: 'In einer Entwicklungsversion sind Updates aus.',
    restart: 'Neu starten und aktualisieren',
  },
```

- [ ] **Step 2: Write the failing test** `src/components/UpdateIndicator.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useUpdateStore } from '@/stores/update'
import { __resetIsPhone, PHONE_MAX_WIDTH } from '@/composables/useIsPhone'
import UpdateIndicator from './UpdateIndicator.vue'

function setup(view: ReturnType<typeof useUpdateStore>['view']) {
  setActivePinia(createPinia())
  const store = useUpdateStore()
  store.view = view
  const install = vi.spyOn(store, 'install').mockResolvedValue()
  return { wrapper: mount(UpdateIndicator), install }
}

describe('UpdateIndicator', () => {
  it('shows nothing unless an update is ready or installing', () => {
    expect(setup({ state: 'idle' }).wrapper.html()).toBe('<!--v-if-->')
    expect(setup({ state: 'downloading', version: '0.2.0' }).wrapper.html()).toBe('<!--v-if-->')
  })

  it('offers the restart, naming the version in its tooltip', async () => {
    const { wrapper, install } = setup({ state: 'ready', version: '0.2.0' })
    const button = wrapper.get('[data-test="update-ready"]')
    expect(button.text()).toBe('Update ready – Restart')
    expect(button.attributes('title')).toContain('0.2.0')
    await button.trigger('click')
    expect(install).toHaveBeenCalledOnce()
  })

  it('ignores clicks while installing', async () => {
    const { wrapper, install } = setup({ state: 'installing' })
    const button = wrapper.get('[data-test="update-ready"]')
    expect(button.text()).toBe('Updating…')
    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')
    expect(install).not.toHaveBeenCalled()
  })

  describe('on a phone', () => {
    beforeEach(() => {
      vi.stubGlobal(
        'matchMedia',
        vi.fn((query: string) => ({
          matches: query === `(max-width: ${PHONE_MAX_WIDTH}px)`,
          addEventListener: () => {},
          removeEventListener: () => {},
        })),
      )
      __resetIsPhone()
    })
    afterEach(() => {
      vi.unstubAllGlobals()
      __resetIsPhone()
    })

    it('says it in one word, the full words in its label', () => {
      const button = setup({ state: 'ready', version: '0.2.0' }).wrapper.get(
        '[data-test="update-ready"]',
      )
      expect(button.text()).toBe('Restart')
      expect(button.attributes('aria-label')).toBe('Update ready – Restart')
    })
  })
})
```

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm exec vitest run src/components/UpdateIndicator.test.ts`
Expected: FAIL, cannot resolve `./UpdateIndicator.vue`.

- [ ] **Step 4: Implement** `src/components/UpdateIndicator.vue`:

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { DownloadCloud } from '@lucide/vue'
import { useUpdateStore } from '@/stores/update'
import { useIsPhone } from '@/composables/useIsPhone'

// A downloaded update, waiting for the user's restart. Nothing restarts on its
// own; an ignored update installs when the app is quit.
const updates = useUpdateStore()
const isPhone = useIsPhone()
const ready = computed(() => (updates.view.state === 'ready' ? updates.view : null))
const installing = computed(() => updates.view.state === 'installing')
</script>

<template>
  <button
    v-if="ready || installing"
    class="sb-item update"
    data-test="update-ready"
    :disabled="installing"
    :title="ready ? $t('update.readyTitle', { version: ready.version }) : $t('update.installing')"
    :aria-label="ready ? $t('update.ready') : $t('update.installing')"
    @click="updates.install()"
  >
    <DownloadCloud :size="14" aria-hidden="true" />
    <template v-if="installing">{{ $t('update.installing') }}</template>
    <template v-else>{{ isPhone ? $t('update.readyShort') : $t('update.ready') }}</template>
  </button>
</template>

<style scoped>
.update {
  flex: none;
  gap: var(--space-1);
  color: var(--primary);
  font-weight: 600;
}
.update:disabled {
  color: var(--text-muted);
  cursor: default;
}
</style>
```

Check `.sb-item` in `StatusBar.vue` is scoped: if it is, its base look (height, padding, background) does not reach this child. In that case copy the `.sb-item` rule's declarations into `.update` here instead of relying on the class.

In `src/components/StatusBar.vue`: `import UpdateIndicator from '@/components/UpdateIndicator.vue'` and, in the template, right before `<SyncIndicator />`:

```vue
<!-- a downloaded desktop update; renders nothing otherwise -->
<UpdateIndicator />
```

- [ ] **Step 5: Run the tests**

Run: `pnpm exec vitest run src/components/UpdateIndicator.test.ts src/components/StatusBar.test.ts`
Expected: PASS. (If `StatusBar.test.ts` does not exist, run only the first file.)

- [ ] **Step 6: Add the audit state.** In `scripts/responsive/states.mjs`, at the end of `STATES`:

```js
  {
    name: 'update ready',
    route: '/',
    set: [{ target: 'store:update', key: 'view', value: { state: 'ready', version: '0.2.0' } }],
    reset: [{ target: 'store:update', key: 'view', value: { state: 'idle' } }],
  },
```

Run (dev server on 1420 in another terminal: `pnpm exec vite`): `pnpm audit:phone --states --width 390 --width 360 --width 320 --shots <scratch folder>`
Expected: "Everything fits." Open the `*-state_update_ready.png` shots and check the status bar: the item is whole, nothing covers it. Follow `.claude/skills/responsive-check/SKILL.md`.

- [ ] **Step 7: Commit**

```bash
git add src/components/UpdateIndicator.vue src/components/UpdateIndicator.test.ts src/components/StatusBar.vue src/i18n/index.ts scripts/responsive/states.mjs
git commit -m "feat(update): \"Update ready – Restart\" in the status bar (#48)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Version and "Check for updates" in Settings → General

**Files:**

- Create: `src/components/settings/AppUpdateRow.vue`, `src/components/settings/AppUpdateRow.test.ts`
- Modify: `src/pages/settings/general.vue`
- Modify: `src/settings/entries.ts` (search entry)

**Interfaces:**

- Consumes: `useUpdateStore()` (`currentVersion`, `view`, `checking`, `lastCheck`, `check(true)`, `install()`); i18n `update.*` from Task 6.

- [ ] **Step 1: Write the failing test** `src/components/settings/AppUpdateRow.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useUpdateStore, type CheckResult, type UpdateView } from '@/stores/update'
import AppUpdateRow from './AppUpdateRow.vue'

function setup(state: { view?: UpdateView; lastCheck?: CheckResult | null; checking?: boolean }) {
  setActivePinia(createPinia())
  const store = useUpdateStore()
  store.currentVersion = '0.1.0'
  store.view = state.view ?? { state: 'idle' }
  store.lastCheck = state.lastCheck ?? null
  store.checking = state.checking ?? false
  const check = vi.spyOn(store, 'check').mockResolvedValue()
  const install = vi.spyOn(store, 'install').mockResolvedValue()
  return { wrapper: mount(AppUpdateRow), check, install }
}

describe('AppUpdateRow', () => {
  it('shows the version and checks on request', async () => {
    const { wrapper, check } = setup({})
    expect(wrapper.text()).toContain('Version 0.1.0')
    await wrapper.get('[data-test="update-check"]').trigger('click')
    expect(check).toHaveBeenCalledWith(true)
  })

  it('says when the app is up to date', () => {
    const { wrapper } = setup({ lastCheck: { kind: 'upToDate' } })
    expect(wrapper.get('[data-test="update-result"]').text()).toBe('Up to date')
  })

  it('says why a check failed', () => {
    const { wrapper } = setup({ lastCheck: { kind: 'failed', error: 'offline' } })
    expect(wrapper.get('[data-test="update-result"]').text()).toBe(
      'Could not check for updates: offline',
    )
  })

  it('says that a development build does not update', () => {
    const { wrapper } = setup({ lastCheck: { kind: 'off' } })
    expect(wrapper.get('[data-test="update-result"]').text()).toBe(
      'Updates are off in a development build.',
    )
  })

  it('cannot start a second check while one runs', () => {
    const { wrapper } = setup({ checking: true })
    const button = wrapper.get('[data-test="update-check"]')
    expect(button.text()).toBe('Checking…')
    expect(button.attributes('disabled')).toBeDefined()
  })

  it('offers the restart once an update is ready', async () => {
    const { wrapper, install } = setup({ view: { state: 'ready', version: '0.2.0' } })
    expect(wrapper.find('[data-test="update-check"]').exists()).toBe(false)
    await wrapper.get('[data-test="update-restart"]').trigger('click')
    expect(install).toHaveBeenCalledOnce()
  })

  it('names the version being downloaded', () => {
    const { wrapper } = setup({ view: { state: 'downloading', version: '0.2.0' } })
    expect(wrapper.get('[data-test="update-result"]').text()).toBe('Downloading version 0.2.0…')
  })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm exec vitest run src/components/settings/AppUpdateRow.test.ts`
Expected: FAIL, cannot resolve `./AppUpdateRow.vue`.

- [ ] **Step 3: Implement** `src/components/settings/AppUpdateRow.vue`:

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUpdateStore } from '@/stores/update'
import SettingRow from '@/components/settings/SettingRow.vue'

// Desktop only (the page shows it under isTauri): the running version, a
// check on request, and the restart once an update is downloaded.
const updates = useUpdateStore()
const { t } = useI18n()

const result = computed(() => {
  const view = updates.view
  if (view.state === 'downloading') return t('update.found', { version: view.version })
  const last = updates.lastCheck
  if (!last || last.kind === 'found') return null
  if (last.kind === 'upToDate') return t('update.upToDate')
  if (last.kind === 'off') return t('update.off')
  return t('update.failed', { error: last.error })
})
</script>

<template>
  <SettingRow id="app-update" label-key="update.label" desc-key="update.desc" as="div">
    <span class="update-row">
      <span class="muted" data-test="update-version">
        {{ $t('update.version', { version: updates.currentVersion ?? '…' }) }}
      </span>
      <button
        v-if="updates.view.state === 'ready'"
        type="button"
        class="cta"
        data-test="update-restart"
        @click="updates.install()"
      >
        {{ $t('update.restart') }}
      </button>
      <button
        v-else
        type="button"
        data-test="update-check"
        :disabled="updates.checking || updates.view.state !== 'idle'"
        @click="updates.check(true)"
      >
        {{ updates.checking ? $t('update.checking') : $t('update.check') }}
      </button>
      <span v-if="result" class="muted small" role="status" data-test="update-result">
        {{ result }}
      </span>
    </span>
  </SettingRow>
</template>

<style scoped>
.update-row {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
```

`src/pages/settings/general.vue` becomes:

```vue
<script setup lang="ts">
import { isTauri } from '@/storage'
import { useSettingsStore } from '@/stores/settings'
import SettingRow from '@/components/settings/SettingRow.vue'
import AppUpdateRow from '@/components/settings/AppUpdateRow.vue'

const settings = useSettingsStore()
const desktop = isTauri()
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.general') }}</h2>

    <SettingRow id="locale" label-key="settings.language" desc-key="settings.languageDesc">
      <select v-model="settings.locale" data-test="locale">
        <option value="en">{{ $t('settings.english') }}</option>
        <option value="de">{{ $t('settings.german') }}</option>
      </select>
    </SettingRow>

    <AppUpdateRow v-if="desktop" />
  </section>
</template>
```

`src/settings/entries.ts`, after the `locale` entry:

```ts
  {
    id: 'app-update',
    sectionId: 'general',
    labelKey: 'update.label',
    descKey: 'update.desc',
    keywordKeys: ['update.check', 'update.version'],
    desktopOnly: true,
  },
```

If `keywordKeys` entries are translated without parameters, `update.version` would show "Version {version}"; in that case use `keywords: ['version']` plus `keywordKeys: ['update.check']`.

- [ ] **Step 4: Run the tests**

Run: `pnpm exec vitest run src/components/settings src/pages/settings src/settings`
Expected: PASS. A test in `src/settings` may check that every entry id appears on its page: `app-update` is rendered by `AppUpdateRow`, which that test may not see. If it fails for that reason, follow how the other `desktopOnly` entries (for example `idle-threshold`) are handled in that test.

- [ ] **Step 5: Commit**

```bash
git add src/components/settings/AppUpdateRow.vue src/components/settings/AppUpdateRow.test.ts src/pages/settings/general.vue src/settings/entries.ts
git commit -m "feat(update): version and check for updates in settings (#48)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: `pnpm release <version>`

**Files:**

- Create: `scripts/release/versions.mjs`, `scripts/release/versions.test.mjs`
- Create: `scripts/release.mjs`
- Create: `scripts/release/check-tag.mjs`
- Modify: `package.json` (`"release"` script)

**Interfaces:**

- Produces: `versionsIn(texts)`, `withVersion(texts, version)`, `bumpError(current, next)`, `tagError(tag, versions)`; `texts` is `{ packageJson, cargoToml, cargoLock, tauriConf }` (file contents as strings). Task 9 runs `node scripts/release/check-tag.mjs <tag>`.

- [ ] **Step 1: Write the failing tests** `scripts/release/versions.test.mjs`:

```js
import { describe, it, expect } from 'vitest'
import { bumpError, tagError, versionsIn, withVersion } from './versions.mjs'

const texts = {
  packageJson:
    '{\n  "name": "x",\n  "private": true,\n  "version": "0.1.0",\n  "dependencies": { "a": "1.0.0" }\n}\n',
  cargoToml:
    '[package]\nname = "app"\nversion = "0.1.0"\nauthors = ["Someone"]\n\n[dependencies]\nserde = { version = "1.0" }\n',
  cargoLock:
    '[[package]]\nname = "anyhow"\nversion = "1.0.0"\n\n[[package]]\nname = "app"\nversion = "0.1.0"\ndependencies = [\n]\n',
  tauriConf: '{\n  "productName": "X",\n  "version": "0.1.0",\n  "identifier": "dev.x"\n}\n',
}

describe('release versions', () => {
  it('reads the version from all four files', () => {
    expect(versionsIn(texts)).toEqual({
      packageJson: '0.1.0',
      cargoToml: '0.1.0',
      cargoLock: '0.1.0',
      tauriConf: '0.1.0',
    })
  })

  it('writes the new version and touches nothing else', () => {
    const next = withVersion(texts, '0.2.0')
    expect(versionsIn(next)).toEqual({
      packageJson: '0.2.0',
      cargoToml: '0.2.0',
      cargoLock: '0.2.0',
      tauriConf: '0.2.0',
    })
    expect(next.cargoToml).toContain('serde = { version = "1.0" }')
    expect(next.cargoLock).toContain('name = "anyhow"\nversion = "1.0.0"')
    expect(next.packageJson).toContain('"a": "1.0.0"')
  })

  it('keeps Windows line endings', () => {
    const crlf = Object.fromEntries(
      Object.entries(texts).map(([k, v]) => [k, v.replace(/\n/g, '\r\n')]),
    )
    expect(versionsIn(withVersion(crlf, '0.2.0')).cargoLock).toBe('0.2.0')
  })

  it('refuses a version that is not plain semver, or not newer', () => {
    expect(bumpError('0.1.0', '0.2.0')).toBeNull()
    expect(bumpError('0.1.9', '0.1.10')).toBeNull()
    expect(bumpError('0.1.0', 'v0.2.0')).toMatch(/x\.y\.z/)
    expect(bumpError('0.1.0', '0.2')).toMatch(/x\.y\.z/)
    expect(bumpError('0.1.0', '0.1.0')).toMatch(/newer/)
    expect(bumpError('0.2.0', '0.1.9')).toMatch(/newer/)
  })

  it('checks that a tag names the version in every file', () => {
    expect(tagError('v0.1.0', versionsIn(texts))).toBeNull()
    expect(tagError('v0.2.0', versionsIn(texts))).toMatch(/0\.2\.0/)
    expect(tagError('0.1.0', versionsIn(texts))).toMatch(/v/)
    const mixed = { ...versionsIn(texts), tauriConf: '0.0.9' }
    expect(tagError('v0.1.0', mixed)).toMatch(/tauriConf/)
  })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm exec vitest run scripts/release/versions.test.mjs`
Expected: FAIL, cannot resolve `./versions.mjs`. (If Vitest does not pick up `.test.mjs` files, add `'scripts/**/*.test.mjs'` to `test.include` in `vitest.config.ts` alongside the existing patterns.)

- [ ] **Step 3: Implement** `scripts/release/versions.mjs`:

```js
// The app's version lives in four files; a release changes all of them at
// once, and CI refuses a tag that does not match them. Pure functions over the
// files' text, so the formatting of everything else stays as it is.

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/
const JSON_VERSION = /("version":\s*")([^"]+)(")/
const CARGO_VERSION = /^(\[package\]\r?\nname = "[^"]+"\r?\nversion = ")([^"]+)(")/m
const LOCK_VERSION = /^(name = "app"\r?\nversion = ")([^"]+)(")/m

const read = (text, re) => text.match(re)?.[2] ?? null
const write = (text, re, version) => text.replace(re, `$1${version}$3`)

export function versionsIn({ packageJson, cargoToml, cargoLock, tauriConf }) {
  return {
    packageJson: read(packageJson, JSON_VERSION),
    cargoToml: read(cargoToml, CARGO_VERSION),
    cargoLock: read(cargoLock, LOCK_VERSION),
    tauriConf: read(tauriConf, JSON_VERSION),
  }
}

export function withVersion({ packageJson, cargoToml, cargoLock, tauriConf }, version) {
  return {
    packageJson: write(packageJson, JSON_VERSION, version),
    cargoToml: write(cargoToml, CARGO_VERSION, version),
    cargoLock: write(cargoLock, LOCK_VERSION, version),
    tauriConf: write(tauriConf, JSON_VERSION, version),
  }
}

/** Why `next` cannot follow `current`, or null when it can. */
export function bumpError(current, next) {
  const n = SEMVER.exec(next)
  if (!n) return `"${next}" is not a version like x.y.z`
  const c = SEMVER.exec(current)
  if (!c) return `the current version "${current}" is not like x.y.z`
  for (let i = 1; i <= 3; i++) {
    if (Number(n[i]) > Number(c[i])) return null
    if (Number(n[i]) < Number(c[i])) break
  }
  return `${next} is not newer than ${current}`
}

/** Why `tag` does not match the files' versions, or null when it does. */
export function tagError(tag, versions) {
  if (!tag.startsWith('v')) return `the tag "${tag}" does not start with v`
  const version = tag.slice(1)
  const wrong = Object.entries(versions).filter(([, v]) => v !== version)
  if (wrong.length === 0) return null
  return `the tag says ${version}, but ${wrong.map(([file, v]) => `${file} says ${v}`).join(', ')}`
}
```

Note: `LOCK_VERSION` matches the crate named `app` (`[package] name` in `src-tauri/Cargo.toml`); it is not the app's brand name.

`scripts/release/check-tag.mjs`:

```js
// CI: refuses to build a release whose tag does not match the version files.
//   node scripts/release/check-tag.mjs v0.2.0
import fs from 'node:fs'
import { tagError, versionsIn } from './versions.mjs'

const texts = {
  packageJson: fs.readFileSync('package.json', 'utf8'),
  cargoToml: fs.readFileSync('src-tauri/Cargo.toml', 'utf8'),
  cargoLock: fs.readFileSync('src-tauri/Cargo.lock', 'utf8'),
  tauriConf: fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'),
}
const error = tagError(process.argv[2] ?? '', versionsIn(texts))
if (error) {
  console.error(error)
  process.exit(1)
}
```

`scripts/release.mjs`:

```js
// Starts a desktop release: sets the version in every file, commits and tags.
//   pnpm release 0.2.0
// It does not push. Pushing the tag starts the release workflow
// (.github/workflows/release.yml), which publishes a draft.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { bumpError, versionsIn, withVersion } from './release/versions.mjs'

const FILES = {
  packageJson: 'package.json',
  cargoToml: 'src-tauri/Cargo.toml',
  cargoLock: 'src-tauri/Cargo.lock',
  tauriConf: 'src-tauri/tauri.conf.json',
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const fail = (message) => {
  console.error(message)
  process.exit(1)
}

const next = process.argv[2]
if (!next) fail('Usage: pnpm release <version>, e.g. pnpm release 0.2.0')
if (git('status', '--porcelain')) fail('Commit or stash your changes first.')

const texts = Object.fromEntries(
  Object.entries(FILES).map(([key, file]) => [key, fs.readFileSync(file, 'utf8')]),
)
const versions = Object.values(versionsIn(texts))
if (new Set(versions).size !== 1) fail(`The files disagree on the version: ${versions.join(', ')}`)
const error = bumpError(versions[0], next)
if (error) fail(error)

const written = withVersion(texts, next)
for (const [key, file] of Object.entries(FILES)) fs.writeFileSync(file, written[key])
git('add', ...Object.values(FILES))
git('commit', '-m', `chore(release): v${next}`)
git('tag', `v${next}`)
console.log(`Tagged v${next}. To build and publish the draft: git push origin main v${next}`)
```

`package.json` `scripts`, after `"audit:phone"`:

```json
    "release": "node scripts/release.mjs"
```

- [ ] **Step 4: Run the tests and check the files agree today**

Run: `pnpm exec vitest run scripts/release/versions.test.mjs`
Expected: PASS (5 tests).
Run: `node scripts/release/check-tag.mjs v0.1.0`
Expected: exits 0, prints nothing (all four files say 0.1.0). If it prints a mismatch, the regex does not fit the real file: fix the regex and add the real shape to the test.

- [ ] **Step 5: Commit**

```bash
git add scripts/release.mjs scripts/release package.json
git commit -m "feat(release): pnpm release bumps, commits and tags (#48)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: The release workflow and its documentation

**Files:**

- Create: `.github/workflows/release.yml`
- Modify: `docs/building.md` (new section "Releasing the desktop app")

**Interfaces:**

- Consumes: `scripts/release/check-tag.mjs` (Task 8), `src-tauri/tauri.release.conf.json` (Task 2), secrets `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, `RELEASES_TOKEN`.

- [ ] **Step 1: Write the workflow** `.github/workflows/release.yml`:

```yaml
name: Release

# A pushed version tag (`pnpm release 0.2.0`, then `git push origin main v0.2.0`)
# builds the Windows installer, signs the update, and publishes a draft release
# with `latest.json` to the public releases repo (`releases` in
# src/config/app-identity.json). Installed apps see it once the draft is
# published by hand.

on:
  push:
    tags: ['v*']

permissions:
  contents: read

jobs:
  windows:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - uses: pnpm/action-setup@v6
      - run: pnpm install --frozen-lockfile
      - name: The tag matches the version files
        run: node scripts/release/check-tag.mjs "${{ github.ref_name }}"
      - name: Where the release goes
        id: target
        shell: bash
        run: |
          repo=$(node -p "require('./src/config/app-identity.json').releases")
          echo "owner=${repo%%/*}" >> "$GITHUB_OUTPUT"
          echo "repo=${repo##*/}" >> "$GITHUB_OUTPUT"
      - run: pnpm lint
      - run: pnpm test
      - uses: dtolnay/rust-toolchain@stable
      - uses: Swatinem/rust-cache@v2
        with:
          workspaces: src-tauri
      - uses: tauri-apps/tauri-action@v0
        env:
          # writes to the public releases repo only (fine-grained, Contents)
          GITHUB_TOKEN: ${{ secrets.RELEASES_TOKEN }}
          TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}
        with:
          owner: ${{ steps.target.outputs.owner }}
          repo: ${{ steps.target.outputs.repo }}
          tagName: ${{ github.ref_name }}
          releaseName: ${{ github.ref_name }}
          releaseDraft: true
          includeUpdaterJson: true
          args: --bundles nsis --config src-tauri/tauri.release.conf.json
```

Check before committing: the current major of `tauri-apps/tauri-action` (use the newest tag, e.g. `@v0` or `@v1`) and that it still has the `owner`, `repo` and `includeUpdaterJson` inputs (its README). Adjust the names if they changed.

- [ ] **Step 2: Check it parses**

Run: `node -e "require('js-yaml')" 2>/dev/null && node -e "console.log(Object.keys(require('js-yaml').load(require('fs').readFileSync('.github/workflows/release.yml','utf8')).jobs))"` or, if `js-yaml` is not installed, `pnpm dlx js-yaml .github/workflows/release.yml > /dev/null`
Expected: prints `[ 'windows' ]` or exits 0.

- [ ] **Step 3: Document it.** Append to `docs/building.md`:

```markdown
## Releasing the desktop app

Windows only. Releases are published to the public repo named in
`releases` in `src/config/app-identity.json`; installed apps check its
newest published release at launch and every four hours.

1. `pnpm release 0.2.0` — sets the version in `package.json`,
   `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and
   `src-tauri/tauri.conf.json`, commits and tags `v0.2.0`. It refuses a
   dirty tree and a version that is not newer.
2. `git push origin main v0.2.0` — the tag starts
   `.github/workflows/release.yml` on a GitHub-hosted Windows runner: lint,
   tests, the NSIS installer, its update signature, and a **draft** release
   with `latest.json` in the public repo.
3. Publish the draft on GitHub. Only then do installed apps see it.

A local `pnpm tauri build` does not sign updates and needs no key: the
signing is switched on by `src-tauri/tauri.release.conf.json`, which only
the workflow passes.

### One-time setup (done 2026-10-19)

- The public repo exists, with a README.
- The update key was made with `pnpm tauri signer generate -w <file>`. Its
  public half is `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`;
  the private key and its password are the repository secrets
  `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`,
  with a backup in the owner's password manager. **Losing them means
  installed apps can never be updated again.**
- `RELEASES_TOKEN` is a fine-grained token with Contents read/write on the
  public repo only. It expires; renew it before then, or releases fail at
  the upload step.

Development builds never check for updates (`update.rs`), so `pnpm tauri dev`
cannot install a published release over itself.
```

- [ ] **Step 4: Run the full checks**

Run: `pnpm format:check && pnpm lint && pnpm test && pnpm build`
Run: `cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/release.yml docs/building.md
git commit -m "ci(release): build, sign and publish a draft Windows release on a tag (#48)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: End-to-end release check (needs the owner)

Nothing here runs without the owner's go-ahead: pushing tags starts paid
CI minutes and publishes files to a public repo, and installing touches the
owner's machine.

- [ ] **Step 1: Ask the owner** to merge the branch to `main` and to approve releasing `0.1.1` and `0.1.2` as test releases.
- [ ] **Step 2:** `pnpm release 0.1.1`, `git push origin main v0.1.1`. Watch the run: `gh run watch --repo knorkyapp/app`. Expected: a draft `v0.1.1` on `knorkyapp/knorky` with `Knorky_0.1.1_x64-setup.exe`, its `.sig`, and `latest.json` naming 0.1.1 and pointing at the installer.
- [ ] **Step 3:** The owner publishes `v0.1.1` and installs it on a Windows machine of their choice. Settings → General shows "Version 0.1.1" and "Up to date" after "Check for updates".
- [ ] **Step 4:** `pnpm release 0.1.2`, push, the owner publishes the draft.
- [ ] **Step 5:** In the installed app: start a timer, "Check for updates" → "Update ready – Restart" appears in the status bar. Click it. Expected: a progress bar, the app restarts on 0.1.2 by itself, the timer still runs with its time intact, and no "the app was closed" prompt. The updater plugin relaunches the app after Restart by default (`restart_after_install`), so the `tauri-plugin-process` fallback is not expected to be needed. If the app does not start again by itself, add `tauri-plugin-process` and call its relaunch after `install` (the spec's original plan) and repeat from Step 4 with 0.1.3.
- [ ] **Step 6:** With 0.1.2 installed, release 0.1.3, wait for "Update ready", then quit from the tray. Expected: the update installs; the app does not reopen after Quit; the next launch is 0.1.3.
- [ ] **Step 7:** Record the results in issue #48 and close it.
