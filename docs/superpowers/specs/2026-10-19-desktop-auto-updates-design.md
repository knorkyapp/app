# Desktop auto-updates — design

Date: 2026-10-19. Issue: #48. Status: sections approved by the owner in
conversation; this document is for the owner's review.

## Goal

The Windows desktop app keeps itself up to date. A new version reaches users
without them downloading anything by hand, never restarts on its own, and
never loses or disturbs a running timer.

Success means: the owner pushes a version tag, approves the draft release in
GitHub, and within four hours every running desktop app shows "Update ready
– Restart". One click, a few seconds, and the app is back on the new version
with its timer still counting and no "the app was closed" prompt.

## Decisions

| Question                 | Decision                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Where releases live      | A new public repo, `knorkyapp/knorky` (new organization `knorkyapp`). It also takes issues from the public. |
| Platforms                | Windows only (NSIS installer). macOS and Linux are not built.                                               |
| Windows code signing     | Not now. First install shows SmartScreen; in-app updates do not. Can be added later without other changes.  |
| Where the build runs     | A GitHub-hosted Windows runner, from this private repo's Actions. Code and logs stay private.               |
| How a release starts     | A pushed version tag (`v0.2.0`), made by `pnpm release <version>`.                                          |
| Who makes it visible     | The release is published as a draft; the owner clicks "Publish" in GitHub.                                  |
| Update ready, timer runs | Offer the restart; the timer carries on through it. Nothing restarts on its own.                            |
| Ignored update           | Installs when the user quits from the tray or the app menu; the app does not reopen.                        |
| Signed out               | The update check runs signed out too: it talks to GitHub, not to the data server, and sends no user data.   |

Cost: the free plan's 2,000 Actions minutes a month cover about 50 Windows
release builds (Windows minutes count double; a build is 15–20 minutes).
Past that, about $0.20 a build; the default $0 spending limit stops builds
rather than charging.

## Part 1: Releasing

### Version bump

`pnpm release <version>` (`scripts/release.mjs`):

1. Refuses a dirty working tree, a version that is not semver, or one not
   greater than the current.
2. Writes the version to `package.json`, `src-tauri/Cargo.toml` (and
   `Cargo.lock` via `cargo update -p <crate> --offline`) and
   `src-tauri/tauri.conf.json`.
3. Commits `chore(release): v<version>` and tags `v<version>`.
4. Does not push. Pushing the tag (`git push origin v<version>`) starts the
   release; the script prints that command.

### CI job

`.github/workflows/release.yml`, on `push: tags: ['v*']`, `runs-on:
windows-latest`:

1. Checks that the tag equals the version in all three files; fails
   otherwise.
2. `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm test`.
3. Builds and publishes with `tauri-apps/tauri-action`:
   - `owner: knorkyapp`, `repo: knorky`, `tagName: v__VERSION__`,
     `releaseDraft: true`, `uploadUpdaterJson: true` (tauri-action@v1);
   - bundle target NSIS only (`--bundles nsis`);
   - `createUpdaterArtifacts: true` in `tauri.conf.json`, so the build also
     writes the installer's `.sig`;
   - env `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
     from secrets, and `GITHUB_TOKEN` set to the `RELEASES_TOKEN` secret.

The release on `knorkyapp/knorky` holds the installer, its signature and
`latest.json`. Apps only see it once the owner publishes the draft:
`releases/latest` ignores drafts.

### Keys and secrets

- **Update key:** made once with `pnpm tauri signer generate`, with a
  password. Private key and password go into this repo's Actions secrets
  (`TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) and
  into the owner's password manager. A lost private key means installed apps
  can never be updated again; the backup is not optional.
- **Public key:** in `tauri.conf.json` → `plugins.updater.pubkey`. Public by
  design.
- **`RELEASES_TOKEN`:** a fine-grained personal access token with
  `Contents: read and write` on `knorkyapp/knorky` only, and nothing else.

### Where the app looks

`https://github.com/knorkyapp/knorky/releases/latest/download/latest.json`.

The app's name is never written literally in code (AGENTS.md). The
repository goes into `src/config/app-identity.json` as
`"releases": "knorkyapp/knorky"`; `crate::identity` builds the URL from it,
and the updater gets it at runtime through `updater_builder().endpoints()`.
A Rust test checks the URL is built from the identity file.

### One-time setup by the owner

Written up in `docs/building.md`, section "Releasing the desktop app":

1. Create the GitHub organization `knorkyapp` and the public repo
   `knorkyapp/knorky` (with a README pointing to the app and the issue
   tracker).
2. Generate the update key; store it as above.
3. Create `RELEASES_TOKEN`; store it as an Actions secret.

## Part 2: Updating inside the app

### Who owns what

The updater lives in Rust, because the tray's Quit is in Rust and must be
able to install a downloaded update while the window is hidden.

- `src-tauri/src/update.rs`:
  - `UpdateState` (managed state): `Idle | Downloading | Ready { version,
bytes } | Installing`. Failures are returned to the caller and logged, not
    kept as a state.
  - command `update_check()`: asks the endpoint (10-minute request timeout);
    when a newer version exists,
    downloads it (the plugin checks the signature) and moves to `Ready`.
    Emits `update-state` to the window on every change.
  - command `update_install()`: writes the update marker, then installs
    (`installMode: passive`: a progress bar, no questions). On Windows the
    installer closes the app and starts the new version (the plugin's
    default `restart_after_install`).
  - command `update_status()`: the current state, for a window that opens
    later.
  - command `take_update_marker()`: returns the marker's time and deletes it.
  - the marker is a small file in the app's data folder holding an ISO time.
- `tray.rs`: Quit (tray and app menu) installs when the state is `Ready`,
  without relaunching, so the next launch is the new version; else exits as
  now.
- Plugin: `tauri-plugin-updater` only. No `tauri-plugin-process` and no
  capability permissions: the app's own commands are allowed by default.
- Development builds never update (`update_check` refuses), so `tauri dev`
  cannot install a release over itself.

### Checking

- `src/stores/update.ts` calls `update_check` at launch and every
  4 hours, only when `isTauri()`. The web app never checks: it gets the new
  version on reload.
- A failed check or download (offline, GitHub down, bad signature) shows
  nothing; it is logged through `createLogger('update')` and the next check
  tries again; a manual check shows the reason. A bad signature is never
  installed.

### Showing it

- **Status bar:** `src/components/UpdateIndicator.vue`, shown only in state
  `Ready`: "Update ready – Restart" / "Update bereit – Neu starten", with
  the version in its title. Click → `update_install`. While `Installing`, it
  shows "Updating…" / "Wird aktualisiert…" and does nothing on click.
- **Settings → General:** a row "Version 0.2.0" with "Check for updates" /
  "Nach Updates suchen", the result ("Up to date" / "Aktuell", or the restart
  button), and the failure when a manual check fails.
- Nothing restarts on its own.

### The running timer

- A running timer is stored by its start time, so it counts through the
  restart without help.
- The app-closed prompt (`useTimePrompt.checkClosedGap`, threshold 60 s)
  would fire after an install that takes more than a minute. At launch,
  before `checkClosedGap`, the app calls `take_update_marker`. A marker less
  than 10 minutes old skips the prompt once. An older marker, or none, leaves
  it as it is, so a crash or a long shutdown still asks.

### Text

All new text in `src/i18n/index.ts`, English and German. The tray menu
("Show Knorky", "Quit"), English-only today, gets translated in the same
change: the window sends its labels with a `set_tray_labels` command at
launch and when the language changes.

## Testing

- **Unit (Vitest):**
  - the update store: no check outside Tauri; check at launch and on the
    interval; state follows `update-state` events; a failed check shows
    nothing.
  - `UpdateIndicator`: hidden unless `Ready`; click installs; `Installing`
    ignores clicks; text in both languages.
  - The settings row: version, manual check, up to date, failure.
  - The marker rule: under 10 minutes skips the prompt; 10 minutes or more,
    or no marker, prompts.
- **Rust (`cargo test`):** the endpoint is built from the identity file; the
  marker round trip (write, take returns it, take again returns nothing);
  tray Quit chooses install only in `Ready`.
- **Release script:** a test for its refusals (dirty tree, bad or lower
  version) and the three files it writes.
- **End to end, by hand:** release `0.1.1` and `0.1.2` (drafts, then
  published), install `0.1.1` on a Windows machine, start a timer, wait for
  "Update ready", restart, and check that the timer is still running and no
  prompt appears. Installing on the owner's PC is the owner's decision, since
  it holds real data.

## Not in scope

macOS and Linux builds; Windows code signing; release notes in the app;
update channels (beta/stable); a forced or minimum version.
