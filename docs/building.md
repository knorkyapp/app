# Building Knorky

## Toolchain

- **Rust**, stable, via rustup. On Windows the MSVC toolchain
  (`stable-x86_64-pc-windows-msvc`), which needs the Visual Studio C++ build
  tools.
- **Node** and **pnpm**. pnpm comes through corepack: `corepack enable`.
- **LLVM (libclang).** The PowerSync SDK generates its SQLite bindings with
  `bindgen`, and `bindgen` needs libclang at build time. Without it the Rust
  build stops with _Unable to find libclang_.

### LLVM on Windows

```sh
winget install LLVM.LLVM
```

This asks for one UAC click. It installs to `C:\Program Files\LLVM`, where
`bindgen` finds libclang on its own; nothing needs to be set.

Without admin rights, take libclang from its Python wheel instead:

```sh
pip download libclang --no-deps
```

Unzip the downloaded `.whl` (it is a zip file) and point `LIBCLANG_PATH` at the
folder that holds `libclang.dll`:

```sh
LIBCLANG_PATH=<unzipped>/libclang-18.1.1.data/platlib/clang/native
```

On macOS the Xcode command line tools bring libclang; on Linux install your
distribution's `libclang-dev` (or `clang`) package.

### System libraries on Linux

On Debian and Ubuntu:

```sh
sudo apt-get install build-essential pkg-config file patchelf libclang-dev \
  libwebkit2gtk-4.1-dev libayatana-appindicator3-dev libdbus-1-dev \
  librsvg2-dev libxdo-dev libssl-dev
```

Saved sign-ins need a Secret Service (GNOME Keyring or KWallet, what most
desktops already run). Without one the app says so instead of keeping tokens
in a plain file.

## Run it

```sh
pnpm install
pnpm tauri dev
```

The dev app runs under the `dev` profile (`scripts/tauri.mjs`): its own data
folder, settings and WebView2 data (bundle identifier
`dev.dantio.knorky.dev`) and its own sign-in in the credential store. It never
opens the installed app's database, so both can run at once; sign in once in
the dev app. Another profile: `$env:KNORKY_PROFILE = 'scratch'` (any name)
before `pnpm tauri dev`.

**Little memory?** The Rust build (PowerSync, SQLite bindings, Tauri) is heavy
to link. If it runs out of memory or the machine grinds, limit parallel
compile jobs: `CARGO_BUILD_JOBS=2 pnpm tauri dev` (PowerShell:
`$env:CARGO_BUILD_JOBS=2`). It only slows the build down.

### Run against another database (debug builds only)

`KNORKY_DB_PATH` makes a **debug** build (`pnpm tauri dev`) open that file
instead of the configured one, for a second instance or a scratch run that
must not touch your real data:

```powershell
$env:KNORKY_DB_PATH = 'C:\temp\scratch\knorky.db'
pnpm tauri dev
```

The dev log says `KNORKY_DB_PATH is active`. The path is never written to
`settings.json`, a pending database move is not applied, and a release build
ignores the variable. Two things stay shared between instances of one
profile: the app's `settings.json` and the OS credential store, so a second
instance is already signed in as the same account. The first `pnpm tauri dev` after a clean
checkout can show a blank window for a minute while Vite transforms the app
for the first time.

### One running copy

A release build runs only once: a second launch brings the running window to
the front and exits. A debug build skips this rule, so it can start next to the
installed app and next to another debug build. To try the rule in a debug
build, set `KNORKY_SINGLE_INSTANCE=1`. Set `KNORKY_DB_PATH` and `KNORKY_PROFILE`
as well, so the run does not touch your real data or sign-in.

### Sample data

On the dev server, open it with `?seed` in the address
(`http://localhost:1420/?seed`), or run `__seedDemo()` in the browser console
(or the desktop app's DevTools), to add three clients with hourly rates, tax and monthly goals, six projects,
two dozen tasks (tagged, estimated, done, non-billable) and three weeks of
time — the same set every time, from `src/dev/demoData.ts`. Handy for layout work and
screenshots. The signed-out web app keeps it only until the page reloads.
Signed in, it would sync into the account, so it asks for
`__seedDemo({ force: true })` first. Release builds do not contain it.

To try it on a phone, start the dev server for the local network
(`pnpm exec vite --host 0.0.0.0`) and open `http://<this computer's IP>:1420/?seed`
on the phone, on the same Wi-Fi. Signing in does not work there: the local
Logto accepts only `localhost`, and the browser database needs a secure page.

For the phone layout on this computer, open `/src/dev/phone.html` on the dev server
(`http://localhost:1420/src/dev/phone.html`): the app in a phone-sized frame,
with a choice of sizes and a button that adds the sample data.

## Verify a change

All four must pass before a change is done:

```sh
cargo test --manifest-path src-tauri/Cargo.toml
pnpm test
pnpm lint
pnpm build
```

A change under `server/` also needs `cargo test --manifest-path
server/Cargo.toml`, which runs against the compose Postgres; see
[server/README.md](../server/README.md).

After a change to the web app's service worker, its build or the browser
database, also run `pnpm check:offline`: see [web-app.md](web-app.md).

## Renaming the app

The name lives in one file, `src/config/app-identity.json` (`name` for what
people read, `slug` for identifiers). The frontend reads it through
`src/config/app.ts` (`APP_NAME`, `APP_SLUG`, `settingKey`), `vite.config.ts`
puts it into `index.html`'s `<title>`, and `src-tauri/build.rs` compiles it
into `src-tauri/src/identity.rs` for the Rust side. Write new code against
those, never the literal name.

What cannot read the file — `tauri.conf.json`, `package.json`, the Docker and
Postgres config, the Railway files, the docs — is changed as text by:

```sh
node scripts/rename-app.mjs NewName --dry-run                        # what would change
node scripts/rename-app.mjs NewName --domain newname.com             # do it
```

A Rust test fails if `tauri.conf.json` disagrees with the JSON file.

Names that are stored or cross the wire, but need no brand, have none: the
`X-Sync-*` headers, the `sync_crud_*` triggers, the `sync-api` crate, the
`powersync` token audience, the Super Productivity export's `trackerIssue`.
A rename never touches them.

A new **slug** is a fresh start for every install: the data folder, the
credential-store entry and every settings key are named after it. Nothing old
is moved or deleted.

## Changing the logo

The logo is `src/assets/logo/logo.svg`: square, and plain enough to read at
16 px. The app shows it, and every icon is built from it by

```sh
pnpm icons
```

which writes the web app's `public/favicon.svg`, `favicon.ico` and
`apple-touch-icon.png`, the installed web app's icons in `src/assets/pwa/`,
the desktop app's set in `src-tauri/icons/`
(through `tauri icon`), and the Claude Code plugin's icon. It draws with the
local Chrome, so Chrome must be installed. Commit what it writes. `pnpm icons --web` leaves
out the desktop set.

The wordmark, the logo with the name beside it, is
`src/assets/logo/wordmark.svg`. The top bar and the welcome screen show it.
Its name is drawn in `currentColor`, so it takes the theme's text colour. The
name is drawn as shapes, not text, so a rename needs a new wordmark too.

## Releasing the desktop app

Each release has a Windows installer and, for Linux, an AppImage and a `.deb`
package. Releases are published to the public repo named in
`releases` in `src/config/app-identity.json`; installed apps check its
newest published release at launch, every hour and when the window comes
back (at most every ten minutes). A new version is offered at the bottom of
the window and downloads on click, or at once with "Download updates
automatically" in Settings → General.

1. `pnpm release 0.2.0` — sets the version in `package.json`,
   `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and
   `src-tauri/tauri.conf.json`, moves the "Unreleased" notes in
   `CHANGELOG.md` under `## 0.2.0 — <date>`, commits and tags `v0.2.0`. It
   refuses a dirty tree, a version that is not newer, and an empty
   "Unreleased" section.
2. `git push origin main v0.2.0` — the tag starts
   `.github/workflows/release.yml` on GitHub-hosted runners. Windows first:
   lint, tests, the NSIS installer, its update signature, and a **draft**
   release with `latest.json` in the public repo. Then Ubuntu 22.04 adds the
   AppImage, the `.deb` and their signatures to that draft. The version's
   section of `CHANGELOG.md` becomes the release's text.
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
  the upload step. The knorkyapp organization must allow fine-grained
  personal access tokens (Organization settings → Personal access tokens),
  and may have to approve the token before it works.
- `POSTHOG_CLI_API_KEY` is a PostHog personal API key that may write error
  tracking. With it, the release build (`pnpm build:release`, Tauri's
  `beforeBuildCommand` in `tauri.release.conf.json`) uploads its source maps
  to PostHog and deletes them, so error reports show the source lines.
  Without it the release still builds, with a warning on the run's page.
  The web app's service on Railway (`app`) needs the same key (see `docs/deploy-railway.md`).

Development builds never check for updates (`update.rs`), so `pnpm tauri dev`
cannot install a published release over itself.
