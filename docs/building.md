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

## Run it

```sh
pnpm install
pnpm tauri dev
```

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
ignores the variable. Two things stay shared between instances: the app's
`settings.json` and the OS credential store, so a second instance is already
signed in as the same account. The first `pnpm tauri dev` after a clean
checkout can show a blank window for a minute while Vite transforms the app
for the first time.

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

The logo has two sources in `src/assets/logo/`: `logo.svg`, the logo itself,
and `logo-small.svg`, a simpler drawing on a 16 px grid for icons of 32 px and
less, where the logo's detail would blur. The app shows `logo.svg`; every icon
is built from the two by

```sh
pnpm icons
```

which writes the web app's `public/favicon.svg` (the small drawing),
`favicon.ico` and `apple-touch-icon.png`, and the desktop app's set in
`src-tauri/icons/` (through `tauri icon`, then the small drawing for the 16–32
px images). It draws with the local Chrome, so Chrome must be installed.
Commit what it writes. The logo is tall; the icons use a square cut of it, set
by `SQUARE` in `scripts/icons.mjs`, which needs a look when the drawing's size
changes.
