# Sync pair: desktop and web side by side

How to use this, and how to sign your own dev apps in to test accounts by
hand: [docs/testing-sync.md](../../docs/testing-sync.md). This page is how
the scripts work.

Runs the desktop app and the web app at the same time, signed in to the local
sync stack as one test user, and measures how long a running timer takes to
show on the other side.

```sh
docker compose up -d                       # the local sync stack, see docs/sync.md
node scripts/sync-pair/run.mjs             # measure, then close both apps
node scripts/sync-pair/run.mjs --keep      # measure, then leave both open
node scripts/sync-pair/run.mjs --no-measure --keep   # just open both, signed in
```

`ROUNDS=5` changes how often each case is measured (default 3).

`setup.mjs` does only step 1 below, for any number of users, and prints what
to type into each app to sign it in by hand.

`tokens.mjs` signs a test user in to Logto with no app at all and prints the
token responses of a sign-in and a refresh.

`mcp-check.mjs` signs a test user in to the MCP endpoint as an AI client
would and calls a few tools; see "Checking the MCP sign-in" in
[docs/testing-sync.md](../../docs/testing-sync.md).

## What it does

1. **Logto.** Creates (or updates) two applications, "Sync pair test
   (desktop)" (Native) and "Sync pair test (web)" (single-page), and a user
   `synctest`, through Logto's Management API. Two, as in production: only a
   Native application accepts the desktop's loopback return address on any
   port. No clicking in the admin console.
2. **Desktop.** Starts `tauri dev` with a config override: its own bundle
   identifier, so its own data folder, settings and WebView2 profile, and its
   Vite server on port 1520 instead of 1420. Two debug-only variables do the
   rest:
   - `<SLUG>_PROFILE=synctest` keeps its credential-store entries apart from
     your own dev app's.
   - `<SLUG>_AUTH_URL_FILE` makes the sign-in write its address to a file
     instead of opening your browser.
3. **Web.** A second Vite server on port 1521, built with the web
   application's id, opened in Chrome with its own profile. The compose API
   allows that origin by default (`CORS_ALLOWED_ORIGINS`).
4. **Sign-in.** Signs both in as `synctest` and switches sync on.
5. **Measure.** Starts and stops timers on one side, through the app's own
   stores, and times how long the other side takes to show the change.

Everything the run keeps lives in `%TEMP%/<slug>-sync-pair` (`$TMPDIR` on
macOS and Linux): both apps' logs, the Chrome profile, and a screenshot of
each app when a run fails. Delete that folder for
a fresh web app. The desktop test profile's data folder is the app data
folder for `dev.dantio.<slug>.synctest`.

## Requirements

- The compose stack up, with Logto set up once (`docs/logto-setup.md`). If
  your `.env` sets `CORS_ALLOWED_ORIGINS`, add `http://localhost:1521` to it.
- On Windows, your own dev desktop app closed: the test copy builds into the
  same `src-tauri/target/debug`, and a running `app.exe` cannot be replaced.
  The script stops with a clear message if it is open. (A separate build
  folder would avoid that, at the cost of several GB.)
- Google Chrome installed (Playwright drives it; no browser download).
- Windows for the desktop side: Playwright attaches to WebView2 over its
  remote debugging port.
