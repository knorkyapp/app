# Deploying to Railway

The same four services as `docker-compose.yml` — **postgres**, **logto**,
**api**, **powersync** — plus **app**, the web app, as five Railway services
in one project, each built from this repository.

One file declares the whole project: [`.railway/railway.ts`](../.railway/railway.ts)
— services, build settings, the volume, domains and variables. Railway's
CLI compares it with the live project and applies the difference. The
Dockerfiles it builds live in `deploy/railway/`. This page is what the file
cannot do: secrets, DNS, the GitHub connection, and the Logto setup.

Read [self-hosting.md](self-hosting.md) first for what each service does.

## Decide the addresses first

Three public addresses are permanent from the first real sign-in. The hosted
Knorky service uses these subdomains of `knorky.com`; a self-hoster
substitutes their own domain throughout.

| Service                 | Address                         | Why it cannot change later                                                                |
| ----------------------- | ------------------------------- | ----------------------------------------------------------------------------------------- |
| logto (port 3001)       | `https://auth.knorky.com`       | It is the token issuer. Changing it invalidates every token ever issued.                  |
| api                     | `https://api.knorky.com`        | It is the API resource registered in Logto, and every desktop build that has it baked in. |
| powersync               | `https://sync.knorky.com`       | Handed to devices by the api; changeable, but every signed-in device reconnects.          |
| logto admin (port 3002) | `https://auth-admin.knorky.com` | Only you use it. Can be removed after setup.                                              |
| app                     | `https://app.knorky.com`        | Registered in Logto as the web app's redirect, and allowed by the api's CORS.             |

The file declares them as custom domains. Create the DNS records Railway
shows for each under the service's **Settings → Networking**. Railway's
generated `*.up.railway.app` names work too, but they tie the issuer to
Railway forever.

## 1. Get the Railway CLI ready

The file needs Railway's CLI 5.42.1 or newer. The SDK it imports is a dev
dependency, so `pnpm install` brings it.

```sh
railway login
railway link          # pick the project and its environment
```

The SDK runs `railway --version` itself, so the CLI must be on the `PATH` of
the shell that runs it.

## 2. Plan and apply

A self-hoster first changes `DOMAIN` and `REPO` at the top of the file.

```sh
railway config plan    # what would change; changes nothing
railway config apply   # shows the plan again and asks before changing anything
```

On a new, empty project the first apply creates all five services, the
volume and the domains. On a running project the plan must show only what
you meant to change. **Railway warns that an apply can delete what the file
leaves out**, so the file must always list every service and the volume.

The file is a named partial (`export const partial = 'app'`): the first apply
records that it owns everything it declares, and later applies delete only
what it owns. Services you add to the same environment from another
repository, each under a partial of its own, are left alone. Once one partial
exists, every file that targets the environment must name one.
`railway config partials list` shows who owns what. Never rename the partial:
ownership stays with the old name until you transfer it.

The services build from the repository's `main` branch: give Railway's
GitHub app access to the repository. If a service ends up without a source,
connect it under **Settings → Source**. Each service redeploys when a push to
`main` touches one of its watch paths.

That needs a deploy trigger on each service, and the file does not make one:
an apply sets a service's repository, not the trigger. After moving the
repository, check **Settings → Source** of every service for "main" under
the branch that deploys; a service without it never redeploys on a push, and
leaves no "skipped" deployment either.

## 3. Secrets

Two values are secrets and stay out of the file, which keeps whatever
Railway holds (`preserve()`). Set them once under each service's
**Variables**:

- **postgres `POSTGRES_PASSWORD`** — a long random string, e.g.
  `openssl rand -hex 32`. The other services reach it through a `${{…}}`
  reference.
- **api `SYNC_SIGNING_KEY`** — generate a fresh one for production, never
  reuse the local `.env` one: `docker compose run --rm api gen-key`.
- **api `INTEGRATION_KEY_SECRET`** — seals the Linear and GitHub tokens
  users keep in their account: `docker compose run --rm api gen-secret`. Keep it: a new one
  makes every stored key unreadable, and users enter theirs again.
- **app `POSTHOG_CLI_API_KEY`** (optional) — a PostHog personal API key that
  may write error tracking. Each build then uploads its source maps to
  PostHog and deletes them (`scripts/release/sourcemaps.mjs`). Without it
  the web app builds and serves the same, and error reports show only the
  minified code.

Everything else is in the file, with a comment where the reason is not
obvious. Two more, explained in "Adding the web app" below:
`CORS_ALLOWED_ORIGINS` on the api, and the web app's
`VITE_KNORKY_CLIENT_ID`. The web app's `VITE_` variables are read when it is
**built**: change one and redeploy, a restart is not enough.

The api has no `OIDC_FETCH_BASE`: it reaches Logto at its public address,
which is also what the issuer is checked against.

## 4. Deploy and check

Deploy order does not matter; each service waits by retrying. Postgres creates
`logto`, `knorky` and `powersync` on its first boot. The api runs its
migrations before it answers `/health`, and PowerSync retries (logging
`PSYNC_S1141`) until the api's migrations have created the publication it
replicates from.

```sh
curl https://api.knorky.com/health                 # 200
curl https://sync.knorky.com/probes/readiness      # 200
curl https://auth.knorky.com/oidc/.well-known/openid-configuration
```

The last one must show `"issuer": "https://auth.knorky.com/oidc"`. If it
shows an internal or `http://` address, `ENDPOINT` is wrong — fix it before
anyone signs in.

The api's MCP endpoint for AI assistants (on because the file sets
`MCP_RESOURCE`) must answer through Railway's edge, unauthenticated, with a
401 and the challenge that tells Claude where to sign in:

```sh
curl -si -X POST https://api.knorky.com/mcp -H 'Content-Type: application/json' -d '{}' | grep -i -e '^HTTP' -e www-authenticate
curl https://api.knorky.com/.well-known/oauth-protected-resource/mcp
```

The first must print a `401` status line and
`www-authenticate: Bearer resource_metadata="https://api.knorky.com/.well-known/oauth-protected-resource/mcp"`;
the second `"resource": "https://api.knorky.com/mcp"` with
`"authorization_servers": ["https://auth.knorky.com/oidc"]`. A 404 means
`MCP_RESOURCE` is not set on the running api.

## 5. Configure Logto

Follow [logto-setup.md](logto-setup.md) at `https://auth-admin.knorky.com`,
with the production addresses:

- the **API resource** identifier is `https://api.knorky.com` — exactly
  `API_RESOURCE`, no trailing slash;
- the redirect URI stays `http://127.0.0.1:3737/callback` (that is on the
  user's own machine, not on Railway);
- set up an email connector, or nobody can receive a sign-in code;
- for AI assistants, follow "AI assistants (MCP)" with the API resource
  `https://api.knorky.com/mcp` — exactly `MCP_RESOURCE`. Its redirect URIs
  are the same as locally: both are Claude's, not Railway's.

The web app needs an application of its own in Logto — a single-page app,
not the desktop's native one. Create it as described under "The web app" in
[logto-setup.md](logto-setup.md), with the redirect URI
`https://app.knorky.com/auth/callback`, and put its App ID in the web
service's `VITE_KNORKY_CLIENT_ID` in `.railway/railway.ts`.

Once it works, consider removing the `auth-admin.knorky.com` domain from
the file. The admin console needs no public address between setup sessions;
add the domain back when you need it.

## 6. Point the app at it

Nothing to do for the hosted service: its addresses and its Logto App ID are
built into the app (`src/config/hosted.ts`), and every build without the
`VITE_` variables uses them. One Logto application serves the desktop and the
web app, with both return addresses registered:
`http://127.0.0.1:3737/callback` and `https://app.knorky.com/auth/callback`.

A deployment at other addresses sets all three variables when it builds:

```sh
VITE_KNORKY_LOGIN_URL=https://auth.example.com/oidc \
VITE_KNORKY_CLIENT_ID=<Logto app ID> \
VITE_KNORKY_API_URL=https://api.example.com \
pnpm tauri build
```

Or per install: **Settings → Account → Use my own server**.

The client ID AI assistants sign in with is separate and optional:
`VITE_KNORKY_MCP_CLIENT_ID` at build time, otherwise `HOSTED_MCP_CLIENT_ID`
in `src/config/hosted.ts`. Without one, Settings → Account → AI assistants says the
server offers no connection; the endpoint itself still works for anyone who has
the ID. The client ID for signing in without a browser works the same way:
`VITE_KNORKY_MCP_DEVICE_CLIENT_ID`, otherwise `HOSTED_MCP_DEVICE_CLIENT_ID`;
without one, the "Your own bot, without a browser" group is left out.

## Adding the web app to a running deployment

A deployment set up before the web app existed has four services and no
CORS setting. Add the web app in this order, so that each step finds what it
needs:

1. **api: add `CORS_ALLOWED_ORIGINS: 'https://app.knorky.com'`** to the
   api's `env` in the file — the web app's exact origin, no trailing slash —
   and apply. It needs an api build from after the web app was added. If the
   deployment shows **Needs approval**, approve it under the service's
   **Deployments**. Check it from your own machine:

   ```sh
   curl -si -X OPTIONS https://api.knorky.com/health \
     -H 'Origin: https://app.knorky.com' \
     -H 'Access-Control-Request-Method: GET' | grep -i access-control-allow-origin
   ```

   It must print `access-control-allow-origin: https://app.knorky.com`.

2. **Logto: create the web app's application**, as in step 5. Note its App
   ID.
3. **app: add its App ID** as `VITE_KNORKY_CLIENT_ID` to the app service's
   `env` in the file, and apply. Connect the service to the repository once
   its build files are on `main`. Create the DNS record Railway shows for
   `app.knorky.com`.
4. **Check it:** open `https://app.knorky.com`, sign in under **Settings →
   Account**, and create a client. It must appear in a second browser, or on
   the desktop app signed in to the same account.

Nothing changes for desktop installs: they keep signing in and syncing as
before.

## Adding AI assistants (MCP) to a running deployment

The api serves `/mcp` once `MCP_RESOURCE` is set; the file sets it to
`https://api.knorky.com/mcp`. Until Logto knows that resource, nobody can get
a token for it, and the app hides the "Connect an AI assistant" block until
it has a client ID — so nothing half-working shows. To switch it on, in this
order:

1. **Logto: create the API resource** `https://api.knorky.com/mcp`, no
   permissions, as in "AI assistants (MCP)" in
   [logto-setup.md](logto-setup.md). Its access token expiration time is
   how long Claude stays signed in when it gets no refresh token; see the
   note on refresh tokens there.
2. **Logto: create the Native application** `AI assistants`, with the
   redirect URIs `https://claude.ai/api/mcp/auth_callback` and
   `http://localhost:33418/callback`. Note its App ID.
3. **api: `MCP_RESOURCE`** in the api's `env` in the file, and apply. Check
   it with the two `curl` lines under "Deploy and check".
   Optionally also an **Input-limited app / CLI** application,
   `AI assistants without a browser`, for clients that sign in with the
   device flow; its App ID goes into `HOSTED_MCP_DEVICE_CLIENT_ID`. See step 5
   under "AI assistants (MCP)" in [logto-setup.md](logto-setup.md).
4. Optional, for ChatGPT: the Logto application `ChatGPT` (step 6 under "AI
   assistants (MCP)" in [logto-setup.md](logto-setup.md)). OpenAI's plugin
   portal then asks to verify the domain: put the token it shows into the
   api's **`OPENAI_APPS_CHALLENGE`** and apply. The api serves it at
   `https://api.knorky.com/.well-known/openai-apps-challenge`; it can stay
   set afterwards.
5. **The app: put the App ID into `HOSTED_MCP_CLIENT_ID`** in
   `src/config/hosted.ts` and push to `main`. The web app rebuilds; desktop
   installs show the block from their next release.
6. **Check it:** in the web app, signed in, Settings → Account → AI assistants shows the
   MCP address and client ID. Add them in claude.ai as a custom connector (see
   [ai-assistant.md](ai-assistant.md)), sign in, and ask Claude to start a
   timer: it must show as running, _Started by your AI assistant_, in the
   web app within seconds.

If step 5 signs in but every request fails with `403 Forbidden: Host header
is not allowed`, the `Host` Railway passes on is not `MCP_RESOURCE`'s host.
The endpoint accepts only that one host (against DNS rebinding), so
`MCP_RESOURCE` must use the custom domain clients connect to, not the
`*.up.railway.app` name.

To switch AI assistants off again, remove `MCP_RESOURCE` and apply: `/mcp`
and its metadata answer 404, and the app hides the block. A timer an AI
assistant left running stays running; the first app that sees it takes it
over after 120 s (see "Timers started by an AI assistant" in
[sync.md](sync.md)).

## Things that will bite

- **Never delete the postgres volume.** It holds every account and every
  synced row. Keep it in `.railway/railway.ts`: an apply without it can delete it.
- **Change settings in the file, not the dashboard.** A dashboard change
  shows up in the next plan as something the apply would undo.
- **Removing the powersync service for good?** Drop its replication slot first
  (see the end of [self-hosting.md](self-hosting.md)); run the SQL through
  `railway connect postgres`. An abandoned slot keeps Postgres's write-ahead
  log forever and fills the volume.
- **Redeploying postgres restarts the database.** Its watch patterns limit
  that to changes under `deploy/railway/postgres/` and `docker/postgres-init/`.
- **A build with only some of the `VITE_` variables** has no service at all:
  **Settings → Account** says so and offers only "use my own server". Set all
  three or none.
- **`MCP_RESOURCE` is permanent once people connect.** It is the audience of
  every AI assistant's token. Changing it means a new Logto API resource, and
  every user removes and adds their connector again. It must also differ from
  `API_RESOURCE`, or the api refuses to start.
- **The init script only runs on an empty volume**, as in compose. A database
  added to it later must be created by hand on an existing deployment.
