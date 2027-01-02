# The web app, installed and without a connection

The web app can be installed from the browser, and for a signed-in person it
opens without a connection. The desktop app has none of this: it is installed
already and carries its own files.

| What                | Where                                                              |
| ------------------- | ------------------------------------------------------------------ |
| Manifest, icons     | `src/pwa/buildFiles.ts`, `src/assets/pwa/` (drawn by `pnpm icons`) |
| Phone bar colours   | `src/styles/browserBars.ts`: one manifest per theme                |
| Service worker      | `src/pwa/sw.js`, written to `/sw.js`                               |
| Added to the build  | the `pwa` plugin in `vite.config.ts`, web build only               |
| Registered, removed | `src/platform/serviceWorker.ts`                                    |

## What is kept

After the app is drawn, a signed-in browser downloads every file of the build
(about 11 MB, less on the wire) into one cache, `app-files`. Signing out
deletes it; a sign-in that only ran out leaves it, as the files are the same for
everyone. The signed-out demo never downloads them. It can be installed all the
same.

Only files that are the same for everyone are kept there. The person's data is
in the browser database, as before (`docs/sync.md`), and the address the
sign-in page returns to is never stored.

Not kept, so missing without a connection: the sounds (browsers ask for them in
parts, which a kept file does not answer), the fonts to choose from until they
have been used once after the first visit, and the page behind a share link.

## From one build to the next

- **A page comes from the server first.** The kept one is shown only when the
  server cannot be reached, answers with an error of its own (5xx), or takes
  longer than 4 seconds. So a deploy is seen on the next load, and
  `src/platform/webUpdate.ts` works as it does without a service worker. With
  the kept page first, an old page would find a newer build on the server and
  load afresh at every page change, each time landing on the old page again.
- **A build is kept whole or not at all.** The new page replaces the old one
  only after all its files have arrived. Until then the build before it opens
  without a connection.
- **The browser database is rebuilt only with the server's word.** A build with
  another `schema.sql` drops the tables and downloads everything again. The
  service worker can start a build that is not the current one, so the launch
  first asks `/version.json` whether this build is (`src/sync/web/currentBuild.ts`).
  Without an answer it waits and says so. Nothing is lost meanwhile. So after an
  update that changes the schema, the app may need a connection once before it
  opens without one again. Of several tabs, one rebuilds and the others wait.

## On your own server

Serve `/sw.js`, `/version.json` and the pages with `Cache-Control: no-cache`, answer `/`
with 200 and not a redirect, a missing file under `/assets/` with 404, and use HTTPS: without it browsers
offer no service worker. `deploy/railway/web/Caddyfile` does all but
the HTTPS.

A browser may clear what a site stores when space runs out, and Safari does so
when a site has not been visited for some time. The installed app asks the
browser not to. Changes that were uploaded are safe either way.

## Checking it

```sh
pnpm check:offline
```

makes three builds and goes through all of the above in the installed Chrome.
Run it after a change to the service worker, the build or the browser database.
It cannot stand in for a phone: try installing and signing in on a real one.

## Taking the service worker away

Deleting the file is not enough: the server then answers `/sw.js` with the
app's page, and browsers keep the worker they have. Publish this as `/sw.js`
instead, and leave it there:

```js
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) =>
  event.waitUntil(caches.delete('app-files').then(() => self.registration.unregister())),
)
```
