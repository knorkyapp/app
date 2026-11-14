# Testing sync with the desktop and the web app

How to run the desktop app and the web app side by side against the local
sync stack, signed in as test users. Two ways:

- **Automatically**, for a quick check or a measurement: one command starts
  both apps, signs them in, and times how long a timer change takes to reach
  the other side.
- **By hand**, for exploring: your own dev apps, signed in to test accounts,
  that you click through yourself.

Both use the same test accounts, which a script creates for you. No clicking
in the Logto admin console is needed beyond its one-time setup.

## Once: the local stack

1. Start the backend: `docker compose --profile dev up -d`. The `dev`
   profile adds Mailpit, which catches Logto's emails (sign-up codes) at
   http://localhost:8025. See "Running it locally" in
   [sync.md](sync.md) for the first-time steps (`.env`, signing key).
2. Set up Logto once: an admin account, the API resource `http://localhost:8080`,
   and username-and-password sign-in. See [logto-setup.md](logto-setup.md),
   steps 1, 4 and 5. The applications in its steps 2 and 3 are not needed
   here: the scripts below create their own.
3. If your `.env` sets `CORS_ALLOWED_ORIGINS`, it must include
   `http://localhost:1420` (the web dev server) and `http://localhost:1521`
   (the automatic run's web server). The compose default already does.

## Automatically

```sh
node scripts/sync-pair/run.mjs                        # measure, then close both apps
node scripts/sync-pair/run.mjs --keep                 # measure, then leave both open
node scripts/sync-pair/run.mjs --no-measure --keep    # just open both, signed in
```

It starts a **separate test copy** of the desktop app (its own data folder,
credential entry and port) and the web app in its own Chrome profile, signs
both in as `synctest`, and switches sync on. Your own dev data and sign-in are
not touched.

On Windows, close your own dev desktop app first: the test copy builds into
the same `src-tauri/target/debug`. The script says so if it is open.

The run ends with a table like this one, measured after the timer change in
[sync.md](sync.md#running-timers-across-devices) (median of three rounds):

```
web starts a timer, desktop idle                 660 ms
web stops it                                     998 ms
desktop starts a timer, web idle                 616 ms
desktop stops it                                 617 ms
web starts a 2nd timer while desktop runs one    624 ms
...
```

Anything above a couple of seconds is worth a look. How the script works, and
where it keeps logs and failure screenshots:
[scripts/sync-pair/README.md](../scripts/sync-pair/README.md).

## By hand

For your own dev apps. If clean, separate copies are enough, the automatic
run with `--no-measure --keep` gives you both apps signed in, ready to click
through, and none of the steps below.

### 1. Create the test accounts

```sh
node scripts/sync-pair/setup.mjs                      # one user: synctest
node scripts/sync-pair/setup.mjs synctest synctest2   # as many as you name
```

It creates (or repairs) two Logto applications and the users, each with an
email address at `<username>@knorky.test`, sets up sign-up and the profile page
(see step 5 of [logto-setup.md](logto-setup.md)), then prints what to type into
each app:

```
Users (password for all: sync-pair-local-only-1)
    synctest
    synctest2

Desktop app: Settings -> Account -> Use my own server
    Login server    http://localhost:3001/oidc
    Application ID  <the desktop application's id>
    Data server     http://localhost:8080

Web app (http://localhost:1420): Settings -> Account -> Use my own server
    Login server    http://localhost:3001/oidc
    Application ID  <the web application's id>
    Data server     http://localhost:8080
```

Running it again is safe. It also resets every named user's password, so a
password changed by hand cannot break the next run.

**Why two applications.** Logto's desktop application type (Native) is the
only one that accepts the desktop's sign-in return address, `127.0.0.1` on a
port the system picks. The web app needs a single-page application, which
accepts exactly `http://localhost:1420/auth/callback`. So the two apps get
different application IDs.

### 2. Sign the desktop app in

1. `pnpm tauri dev`.
2. **Settings → Account → Use my own server.** Tick **Use my own server** and
   fill in the desktop values from step 1.
3. **Save server details**, then **Sign in or create an account.** Your
   browser opens Logto. Sign in as `synctest`.
4. Back in the app, answer the first-sync question and **Turn on sync** if
   it is still off.

**Your own dev data.** Signing in uploads this app's local data to the local
server. That stays on your machine, but it mixes your dev data into the test
account. To click around without that, use
`node scripts/sync-pair/run.mjs --no-measure --keep` instead: it opens a
separate test copy of each app, already signed in, and leaves your dev app's
data, settings and sign-in alone.

### 3. Sign the web app in

`pnpm tauri dev` already runs the web dev server: open
**http://localhost:1420** in a browser. That page is the web app, not the
desktop one.

1. **Settings → Account → Use my own server.** Tick it and fill in the
   **web** values from step 1.
2. **Save server details**, then **Sign in or create an account.** Sign in as
   `synctest`.
3. **Turn on sync** if it is still off.

The server details are stored by each app separately, so one dev server
serves both apps with different application IDs.

Do not put `VITE_KNORKY_LOGIN_URL`, `VITE_KNORKY_CLIENT_ID` and
`VITE_KNORKY_API_URL` in an `.env.local` for this. They are build settings
for the whole dev server, so the desktop and the web app would both get the
same application ID, and one of them could not sign in.

### 4. More devices and users

- **A second web device:** another browser profile, or a private window. Each
  has its own database and sign-in, so it behaves like another computer.
  Sign it in as `synctest` too.
- **A second user:** sign a device in as `synctest2`. Its data stays separate:
  each user only ever receives their own rows.
- **Switching accounts:** sign the desktop out, then in as `synctest2`. The
  app warns that this device's data belongs to the previous account.

### 5. Check that it works

- The status bar, bottom right, says the app is synced. "Offline" on the web
  app usually means a CORS problem (see below).
- Start a timer in one app. It appears in the other within about a second.
  Stop it there; it stops in the first.
- **Settings → Account** shows the signed-in user and the sync status. Changes
  the server refused are listed there too.

## Signing in without an app

To see what Logto itself sends back, with no app in between:

```sh
node scripts/sync-pair/tokens.mjs            # as synctest
node scripts/sync-pair/tokens.mjs synctest2  # as another test user
```

It signs the user in through a hidden Chrome, exactly as the web app would,
then refreshes once. For each step it prints the fields of the response and
the claims in the id token (decoded, not verified). Use it to check how the
provider behaves before relying on it in code, for example whether a refresh
brings a new id token with a changed name. It needs only the local stack and
Chrome; neither app has to run.

## Checking the MCP sign-in

Signs the test user in to the MCP endpoint the way an AI client does, then
calls a few tools with the token. It needs an API with `MCP_RESOURCE` set to
exactly the address it checks, by default `http://localhost:18080/mcp`: for
example the server from your branch, run with `cargo run` in `server/` with
`BIND=127.0.0.1:18080` and `MCP_RESOURCE=http://localhost:18080/mcp` (the
rest as in `.env`). The compose api on 8080 keeps running.

```sh
node scripts/sync-pair/mcp-check.mjs
MCP_URL=http://localhost:8080/mcp node scripts/sync-pair/mcp-check.mjs  # another API
COMPOSE_DIR=../main-checkout node scripts/sync-pair/mcp-check.mjs       # from a git worktree
```

It creates (or repairs) the API resource for that address and a Native
application "AI assistants (test)" with Claude's and Claude Code's return
addresses, then checks, each step printed as PASS or FAIL:

- Logto accepts both return addresses.
- The sign-in can be found from `/mcp`'s 401 alone: its `WWW-Authenticate`,
  the resource metadata, Logto's discovery document.
- A code flow with PKCE, asking for the scopes the metadata lists plus
  `offline_access` and no consent prompt, brings an access token (a JWT for
  the MCP address; its `aud`, `iss`, `sub` and `scope` are printed). Whether
  a refresh token came too is printed as INFO: Logto withholds it from a
  Native application without `prompt=consent`.
- A second sign-in with `prompt=consent` brings a refresh token.
- `initialize`, `tools/list`, `list_projects` and `get_running_timers` work
  with that token, and `/sync/status` on both APIs refuses it.

### Checking the MCP sign-in without a browser

```sh
node scripts/sync-pair/mcp-device-check.mjs
```

Same API as above. It creates (once) a device-flow application "AI
assistants without a browser (test)" and signs the test user in with the
device flow; a headless browser plays the person who confirms the code. It
checks that the browser sign-in application refuses the device flow, that
the token endpoint answers `authorization_pending` until the code is
confirmed, that the first access token is a JWT for the MCP address and a
refresh token comes with it, that a refresh with `resource` brings another
one, and that `list_projects` works with it. Whether the old refresh token
still works after a refresh is printed as INFO.

It exits non-zero if any step fails. A worktree has no `.env` and no compose
stack of its own: `COMPOSE_DIR` names the checkout that runs it.

## Starting over

- **A user's password:** run `setup.mjs` again.
- **A user and their account:** delete the user in the Logto admin console,
  http://localhost:3002 → User management. Their rows stay in the
  application database until deleted there.
- **The web app's data:** clear the site data for `localhost:1420` in the
  browser, or delete `%TEMP%/knorky-sync-pair/chrome-profile` for the
  automatic run's Chrome.
- **The automatic run's desktop copy:** its data folder is the app data
  folder for `dev.dantio.knorky.synctest`. Its sign-in is under the same name
  in the system's credential store.

## Troubleshooting

**The web app signs in but says "Offline".** The API refuses requests from
the web app's address. Add that address to `CORS_ALLOWED_ORIGINS` and run
`docker compose up -d api`.

**`invalid_redirect_uri` in the browser.** The application ID belongs to the
other app: the desktop's ID typed into the web app, or the other way round.
Run `setup.mjs` again and copy the right one.

**`run.mjs` stops with "Your dev desktop app is running".** Close it; see
"Automatically" above.

**The desktop build fails with "no space on device".** A dev build of the
desktop app needs several GB in `src-tauri/target`. Free space on that drive
and run it again.
