# Installable web app (PWA) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People can install the web app on a phone or computer, and a signed-in one opens without a connection.

**Architecture:** The web build gets a manifest, icons and a small hand-written service worker, all emitted by one Vite plugin that the desktop build skips. Pages come from the network first and from the cache only when the network fails, so a deploy is picked up as today and the update check in `src/platform/webUpdate.ts` works as before. Hashed files come from the cache first.

**Tech Stack:** Vite 8 plugin API, Service Worker and Cache APIs, Vitest, playwright-core. No new dependency.

**Spec:** none was written; the decisions are below.

## Decisions

- **Tauri and PWA stay separate.** Tauri brings no PWA support. Its build carries its own files and must contain no manifest, service worker or PWA icon. `TAURI_ENV_PLATFORM` (`isDesktopBuild` in `vite.config.ts`) tells them apart.
- **No `vite-plugin-pwa`.** Version 2.0.0 supports Vite 8, but its default serves the cached page first. An old page would then see a newer `version.json` and do a full load on every page change, landing on the old page again. Network-first needs about 80 lines of our own.
- **Offline always gets one complete build.** Only the worker's `install` stores the page, together with every file it needs. A page loaded online is not stored by itself: offline before its files had arrived, it would be a blank screen. Until the new worker is installed, offline opens the build before it.
- **The browser database is rebuilt only when the server confirms this build is the current one.** Today any build that finds another schema drops the tables and downloads again (`src/sync/schemaStamp.ts`). Offline that leaves an empty app, and moves unsent changes to the not-saved list. With a service worker both an older and a newer build can start offline, so the launch waits for the server instead (Task 1). Comparing build ids would not do: after a rollback the older build is the right one.
- **Registered only when signed in.** The signed-out demo saves nothing, so it does not download the files. Installing works either way, from the browser's own menu. Signing out removes the worker and its files.
- **No install button, push messages or background sync** in this piece of work.

## Global Constraints

- The app's name is never written literally in code: read `src/config/app-identity.json`.
- A test file that touches no page starts with `// @vitest-environment node`.
- Log through `createLogger` (`src/utils/log.ts`), never `console.*`.
- No Rust, Tauri or Docker build on the developer's PC; the full test suite runs in CI.
- No `CHANGELOG.md` line: this changes only the web app.
- Every user-facing text goes through `src/i18n/index.ts` in English and German; every button is a `BaseButton`.
- Merging to `main` deploys production: stop at a draft pull request.

## Review Focus

1. Offline with a build whose schema differs from the database's: nothing is dropped, the app says it needs a connection once, and goes on by itself when there is one (tests in Task 1).
2. The server answers 502 during a deploy: an installed app opens from the cache instead of showing the error (test in Task 3).
3. A share link (`/share`) opened offline in a browser that has the app: never the app's page (test in Task 3).
4. The sign-in return `/auth/callback?code=…`: the address and its code are never stored in the cache (test in Task 3).
5. A connection that accepts the request but never answers: the cached page opens after 4 seconds (test in Task 3).

---

### Task 1: Rebuild the browser database only with the server's word

**Files:**

- Create: `src/sync/web/currentBuild.ts`, `src/sync/web/currentBuild.test.ts`
- Modify: `src/sync/web/webDatabase.ts` and its test, `src/sync/web/webRuntime.ts`, `src/platform/webUpdate.ts` (export its `fetchBuildId`), `src/stores/schemaUpgrade.ts`, `src/components/SchemaUpgradeDialog.vue` and its test, `src/i18n/index.ts`

**Interfaces:**

- Consumes: `BUILD_ID` and `reloadForMissingFile` from `webUpdate.ts`.
- Produces: `untilCurrentBuild(env?): Promise<void>` in `currentBuild.ts`; `OpenOptions.confirmRebuild?: () => Promise<void>`, awaited by `openWebDatabase` as the first thing when `checkSchema` says `outdated`, whether or not changes wait; `needsConnection: Ref<boolean>` and `retryConnection(): void` in the `schemaUpgrade` store.

- [ ] **Step 1: Write the failing tests**
  - `untilCurrentBuild` resolves when the server's id equals `BUILD_ID`
  - with a different id it reloads once through `reloadForMissingFile` and does not resolve
  - with `null` (offline, 5xx) it sets `needsConnection`, asks again on `retryConnection()`, on the window's `online` event and every 10 s, then resolves and clears the flag
  - a different id within the reload guard's 10 s keeps waiting instead of looping
  - `openWebDatabase` on an outdated database whose `confirmRebuild` never resolves drops no table and keeps the queue; a current or fresh database never calls it
  - the dialog shows the message and its button while `needsConnection` is set
- [ ] **Step 2: Run them.** They fail: the function and the option do not exist.
- [ ] **Step 3: Implement.** `webRuntime.ts` passes `confirmRebuild: untilCurrentBuild` only when `import.meta.env.PROD`: the dev server has no `version.json`. The dialog's texts: "Connect to the internet once" / "The app was updated and needs to download your data again. Your unsent changes are kept." with the button "Try again"; German: "Einmal mit dem Internet verbinden" / "Die App wurde aktualisiert und muss deine Daten neu laden. Nicht gesendete Änderungen bleiben erhalten." / "Erneut versuchen".
- [ ] **Step 4: Run them again.** All pass. Run `pnpm audit:phone --states` and look at the dialog.
- [ ] **Step 5: Commit.** `fix(web): the browser database is rebuilt only while the server can be reached`

### Task 2: Manifest and icons

**Files:**

- Create: `src/pwa/buildFiles.ts`, `src/pwa/buildFiles.test.ts`, `src/assets/pwa/icon-192.png`, `src/assets/pwa/icon-512.png`, `src/assets/pwa/icon-maskable-512.png`
- Modify: `scripts/icons.mjs`, `vite.config.ts`, `index.html`, `tsconfig.node.json` (add `src/pwa/buildFiles.ts` to `include`), `docs/building.md` ("Changing the logo")

**Interfaces:**

- Produces: `webManifest(name: string): object`, `PWA_ICONS: readonly string[]` (the three file names), and a Vite plugin named `pwa` in `vite.config.ts` with `apply: 'build'`, left out when `isDesktopBuild`.

- [ ] **Step 1: Write the failing test** in `buildFiles.test.ts` (node environment)

```ts
it('describes an app of its own, opened at the start page', () => {
  expect(webManifest('Name')).toMatchObject({
    id: '/',
    name: 'Name',
    short_name: 'Name',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  })
})
```

Two more tests: `background_color` and `theme_color` equal the first `--bg` in `src/styles/tokens.css` (`#f7f8fa`); each icon file's PNG header (bytes 16–23) gives the size the manifest states.

- [ ] **Step 2: Run it.** `pnpm vitest run src/pwa` fails: the module does not exist.
- [ ] **Step 3: Draw the icons.** In `scripts/icons.mjs`, write the three files with `png()`: 192 and 512 transparent; maskable 512 with `{ inset: 51, background: '#3fe6c0' }` (the logo's own circle colour, so the glyph stays inside the safe zone). Write them before the desktop set and add a `--web` flag that stops there, so the Tauri CLI does not run. Run `pnpm icons --web`.
- [ ] **Step 4: Write `webManifest` and the plugin.** In `generateBundle` it emits `manifest.json` and `icons/<name>`. In `transformIndexHtml` it adds `<link rel="manifest" href="/manifest.json">` to `index.html` only, not to `share.html`. The name is `.json` because every server already knows its type.
- [ ] **Step 5: Colour the phone's status bar.** Add to `index.html`: `<meta name="theme-color" content="#f7f8fa" media="(prefers-color-scheme: light)" />` and the same with `#15171c` for dark.
- [ ] **Step 6: Verify.** `pnpm vitest run src/pwa` passes. `pnpm build` gives `dist/manifest.json`, `dist/icons/` and the link in `dist/index.html`, none in `dist/share.html`. A desktop build gives none of them; in PowerShell: `$env:TAURI_ENV_PLATFORM='windows'; pnpm exec vite build --outDir "$env:TEMP/desktop-check"; Remove-Item Env:TAURI_ENV_PLATFORM`.
- [ ] **Step 7: Commit.** `feat(web): a manifest and icons, so the web app can be installed`

### Task 3: The service worker

**Files:**

- Create: `src/pwa/sw.js`, `src/pwa/sw.test.ts`

**Interfaces:**

- Produces: plain JavaScript without imports, like `src/styles/boot-theme.js`. It contains the placeholder `__PRECACHE__` once, which the build replaces with a JSON array of paths such as `"/assets/main-X.js"`. Cache name: `app-files`.

Behaviour:

| Event                                                                  | What happens                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `install`                                                              | Fetch each listed path not yet in the cache, then `/index.html` with `cache: 'reload'`. Fail when an answer is not 200, or when the page names an `/assets/*` file that is not listed (a deploy is under way). Store the page last. Then `skipWaiting()`. |
| `activate`                                                             | Delete cached `/assets/*` that are not listed; then `clients.claim()`.                                                                                                                                                                                    |
| Page load (`GET`, `mode: 'navigate'`)                                  | Network; nothing is stored. On a network error, a 5xx, or no answer within 4 s: the cached `/index.html`; without one, whatever the network gives.                                                                                                        |
| `GET` of `/assets/*` without a `Range` header                          | Cache, else network; nothing is stored.                                                                                                                                                                                                                   |
| `GET` of `/fonts/*`                                                    | Network; a 200 that is not HTML is stored. On a network error: cache.                                                                                                                                                                                     |
| `/share`, `/share.html`, `/version.json`, other origins, anything else | Not handled: no `respondWith`.                                                                                                                                                                                                                            |

- [ ] **Step 1: Write the failing tests** (node environment). Run the source with `new Function('self', 'caches', 'fetch', source)` against a small fake: a cache whose `put` reads the body and refuses a used body or any status but 200, as a real one does; recorded listeners, a `fetch` mock, Vitest fake timers. Read the source with `import source from './sw.js?raw'`, so `pnpm test:changed` notices a change. One test for each:
  - install stores every listed file and the page, and fetches nothing already cached
  - install fails when a listed file answers 404, and the page cached before stays
  - install fails when the page names an asset that is not listed
  - activate deletes `/assets/old.js`, keeps listed assets, `/index.html` and `/fonts/x.woff2`
  - a page load online returns the network's page and leaves the cached one as it is
  - a 502 returns the cached page (2)
  - a page load of `/share` is not handled (3)
  - after loading `/auth/callback?code=abc`, the cache holds no new entry (4)
  - with a `fetch` that never settles, the cached page arrives after 4000 ms and not before (5)
  - with no cached page, a slow answer is waited for
  - an asset that answers 404 is returned as 404 (`webUpdate.ts` relies on it)
  - an asset request with a `Range` header is not handled (sounds ask that way)
  - a font is stored from the network and served from the cache offline; an HTML answer for one is not stored
  - a request to another origin and `/version.json` are not handled
- [ ] **Step 2: Run them.** `pnpm vitest run src/pwa/sw.test.ts` fails: no such file.
- [ ] **Step 3: Write `src/pwa/sw.js`** to the table above.
- [ ] **Step 4: Run them again.** All pass.
- [ ] **Step 5: Commit.** `feat(web): a service worker that keeps the app's files`

### Task 4: Build it and register it

**Files:**

- Create: `src/platform/serviceWorker.ts`, `src/platform/serviceWorker.test.ts`
- Modify: `src/pwa/buildFiles.ts`, `src/pwa/buildFiles.test.ts`, `vite.config.ts`, `src/main.ts`, `src/platform/webSyncBackend.ts` and its test

**Interfaces:**

- Consumes: `__PRECACHE__` in `src/pwa/sw.js` (Task 3), the `pwa` plugin (Task 2).
- Produces: `precacheList(fileNames: string[]): string[]`, `serviceWorkerSource(source: string, files: string[]): string`, and `registerServiceWorker(container?: ServiceWorkerContainer): Promise<void>`, whose default is `navigator.serviceWorker`; `removeServiceWorker(container?: ServiceWorkerContainer): Promise<void>`.

- [ ] **Step 1: Write the failing tests**

```ts
it('keeps what the app needs offline, and nothing it does not', () => {
  expect(
    precacheList([
      'assets/main-A.js',
      'assets/main-A.css',
      'assets/iosevka-latin-400-normal-A.woff2',
      'assets/pop-A.webm',
      'assets/wa-sqlite-D-q_tV18.wasm',
      'assets/wa-sqlite-async-D-q_tV18.wasm',
      'assets/mc-wa-sqlite-A.wasm',
      'assets/mc-wa-sqlite-async-A.wasm',
      'assets/share-A.js',
      'assets/share-A.css',
      'fonts/fira-code-latin-400-normal.woff2',
      'index.html',
      'version.json',
    ]),
  ).toEqual([
    '/assets/iosevka-latin-400-normal-A.woff2',
    '/assets/main-A.css',
    '/assets/main-A.js',
    '/assets/wa-sqlite-D-q_tV18.wasm',
  ])
})
```

Hashes contain `-` and `_`, hence the odd names. Sounds are left out: browsers ask for them with `Range`, so they are silent offline.

Also: `serviceWorkerSource` throws when the placeholder is missing, or unless exactly one `.wasm` is listed, so a changed file name fails the build; `registerServiceWorker` calls `register('/sw.js')` and `navigator.storage.persist()` (a refusal is fine), does nothing without a container (an insecure page), and logs a refused registration instead of throwing; `removeServiceWorker` unregisters it and deletes the `app-files` cache.

- [ ] **Step 2: Run them.** They fail: the functions do not exist.
- [ ] **Step 3: Implement.** The `pwa` plugin emits `sw.js` from `generateBundle` with `order: 'post'`, so the bundle is complete. In `main.ts`, after `app.mount`, import and call `registerServiceWorker` only when `import.meta.env.PROD && !isTauri() && hasStoredSession()`. `signOut` in `webSyncBackend.ts` calls `removeServiceWorker` before it reloads; a failure is logged and does not stop the sign-out.
- [ ] **Step 4: Verify.** The tests pass. After `pnpm build`, `dist/sw.js` holds no `__PRECACHE__`, every path it lists exists in `dist/`, and every file in `dist/assets/` it does not list is a sound, one of the three other `.wasm`, or the share page's own.
- [ ] **Step 5: Commit.** `feat(web): the signed-in web app opens without a connection`

### Task 5: Prove it in a real browser, and document it

**Files:**

- Create: `scripts/check-offline.mjs`, `docs/web-app.md`
- Modify: `package.json` (`"check:offline": "node scripts/check-offline.mjs"`), `docs/building.md` (link)

**Interfaces:**

- Consumes: a finished `dist/`. Takes its approach from `scripts/perf-startup.mjs`: `vite preview`, local Chrome, the made-up session.

- [ ] **Step 1: Write the check.** With service workers allowed and without `context.route` (it gets in their way; the made-up `.invalid` addresses fail by themselves): open `/`, wait for `navigator.serviceWorker.ready` and for the cache to hold `/index.html`, then stop the preview server. Offline, load `/`, `/settings` and one more page the first visit did not open. Each must draw its heading, `crossOriginIsolated` must be `true`, the database must open, and no request for `/assets/*` may fail. Exit 1 otherwise, naming the page and the request.
- [ ] **Step 2: Show that it can fail.** Remove the `.wasm` path from `dist/sw.js` by hand: the check must exit 1. Rebuild: it passes.
- [ ] **Step 3: Check the update, in the same script.** Make a second build into a temporary folder (`vite build --outDir`): its build id differs, so its entry script has a new name. Serve it at the same address in place of the first. Online, the first load runs the new one. After the new worker is active, offline runs it too, and the old script is gone from the cache.
- [ ] **Step 4: Write `docs/web-app.md`.** What is cached and when, why pages are network-first, what a self-hosted server must send (`/sw.js` with `Cache-Control: no-cache`, as the Caddyfile does for every path outside `/assets/`), that browsers may delete stored data of sites not visited for long, and how to remove the service worker: publish a `sw.js` that deletes the `app-files` cache and calls `registration.unregister()`. Deleting the file alone is not enough: the server answers `/sw.js` with the app's page, and browsers keep the old worker.
- [ ] **Step 5: Run everything.** `pnpm format:check`, `pnpm lint`, `pnpm build`, `pnpm test:changed`, `pnpm check:offline`; the full `pnpm test` in CI.
- [ ] **Step 6: Commit and open a draft pull request.** It stays a draft until these have been tried on real devices. If sign-in cannot return to the installed app on an iPhone, fix that first or document the iPhone as not supported:
  - Android Chrome: install, sign in inside the installed app, close it, airplane mode, open it.
  - iPhone Safari: add to the home screen, then the same. It has storage of its own, so a sign-in from Safari does not carry over, and the sign-in page must return to the installed app.
  - Both: every page has a way back without the browser's Back button.
