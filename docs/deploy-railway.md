# Deploying to Railway

The same four services as `docker-compose.yml` — **postgres**, **logto**,
**api**, **powersync** — plus **web**, the web app, as five Railway services
in one project, each built from this repository. The per-service files live
in `deploy/railway/`; this page is everything that cannot live in a file:
service settings, variables, domains, and the Logto setup.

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
| web                     | `https://app.knorky.com`        | Registered in Logto as the web app's redirect, and allowed by the api's CORS.             |

Add them under Railway → service → Settings → Networking → Custom Domain,
and create the DNS records Railway shows you. Railway's generated
`*.up.railway.app` names work too, but they tie the issuer to Railway
forever.

## 1. Create the project and services

Push this repository to GitHub, then in Railway: **New project → Empty
project**. Add five services with **+ Create → GitHub Repo**, all pointing at
this repository and its `main` branch, and rename them **exactly**
`postgres`, `logto`, `api`, `powersync`, `web` — the variables below
reference them by name. Each service redeploys when a push to `main` touches
one of its watch paths.

Railway no longer accepts a custom config file path on new projects (it
answers that "Config as Code" is deprecated), so the `railway.json` files in
`deploy/railway/` are a record of the settings rather than something Railway
reads. Enter them under each service's **Settings**:

| Service   | Root directory | Dockerfile path                       | Health check        | Watch paths                                               |
| --------- | -------------- | ------------------------------------- | ------------------- | --------------------------------------------------------- |
| postgres  | _(repo root)_  | `deploy/railway/postgres/Dockerfile`  | —                   | `/deploy/railway/postgres/**`, `/docker/postgres-init/**` |
| logto     | _(repo root)_  | `deploy/railway/logto/Dockerfile`     | —                   | `/deploy/railway/logto/**`                                |
| api       | `/server`      | `Dockerfile`                          | `/health`           | `/server/**`, `/deploy/railway/api/**`                    |
| powersync | _(repo root)_  | `deploy/railway/powersync/Dockerfile` | `/probes/readiness` | `/deploy/railway/powersync/**`, `/docker/powersync/**`    |
| web       | _(repo root)_  | `deploy/railway/web/Dockerfile`       | `/`                 | as listed in `deploy/railway/web/railway.json`            |

Give every health check a timeout of 300 seconds: the first boot runs
migrations before the service answers.

Every service restarts on failure, up to 10 times. The api is the only one
built from `server/` — its existing `Dockerfile` is used unchanged.

**postgres needs a volume.** Right-click the service → **Attach volume**, mount
path `/var/lib/postgresql/data`. Without one, every redeploy starts with empty
databases.

Do **not** give postgres a public domain or TCP proxy. Nothing outside the
project needs it; use `railway connect postgres` for a shell.

## 2. Variables

Paste each block into the service's **Variables → Raw Editor**. `${{…}}` are
Railway references and resolve on their own; fill in only the two secrets.

**postgres**

```
POSTGRES_USER=knorky
POSTGRES_PASSWORD=<a long random string, e.g. `openssl rand -hex 32`>
POSTGRES_DB=postgres
```

**logto**

```
PORT=3001
ADMIN_PORT=3002
TRUST_PROXY_HEADER=1
DB_URL=postgres://${{postgres.POSTGRES_USER}}:${{postgres.POSTGRES_PASSWORD}}@${{postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/logto
ENDPOINT=https://auth.knorky.com
ADMIN_ENDPOINT=https://auth-admin.knorky.com
```

**api**

```
PORT=8080
BIND=[::]:8080
TRUST_PROXY_HEADER=1
DATABASE_URL=postgresql://${{postgres.POSTGRES_USER}}:${{postgres.POSTGRES_PASSWORD}}@${{postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/knorky
OIDC_ISSUER=${{logto.ENDPOINT}}/oidc
API_RESOURCE=https://api.knorky.com
POWERSYNC_PUBLIC_URL=https://sync.knorky.com
SYNC_SIGNING_KEY=<output of gen-key, see below>
RUST_LOG=info,sync_api=info,tower_http=debug
CORS_ALLOWED_ORIGINS=https://app.knorky.com
```

**web**

```
PORT=8080
VITE_KNORKY_LOGIN_URL=https://auth.knorky.com/oidc
VITE_KNORKY_CLIENT_ID=<the Logto web application's ID, see step 5>
VITE_KNORKY_API_URL=https://api.knorky.com
```

The three `VITE_` variables are read when the web app is **built**: change
one and redeploy, a restart is not enough.

**powersync**

```
PORT=8080
PS_DATA_SOURCE_URI=postgresql://${{postgres.POSTGRES_USER}}:${{postgres.POSTGRES_PASSWORD}}@${{postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/knorky
PS_STORAGE_URI=postgresql://${{postgres.POSTGRES_USER}}:${{postgres.POSTGRES_PASSWORD}}@${{postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/powersync
PS_JWKS_URI=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:8080/.well-known/jwks.json
```

Why the less obvious ones are there:

- **`SYNC_SIGNING_KEY`** — generate a fresh one for production, never reuse
  the local `.env` one: `docker compose run --rm api gen-key`.
- **`BIND=[::]:8080`** — Railway's private network is IPv6-only in projects
  created before 16 October 2025. `[::]` accepts IPv6 and IPv4 alike (checked
  in a container: the loopback IPv4 healthcheck still answers).
- **`TRUST_PROXY_HEADER=1` on api** — every request reaches the api from
  Railway's edge proxy, so without it all users share one rate limit. Railway
  strips any client-sent `X-Forwarded-For` and sets its own, so the header
  cannot be forged here. Never set this on an api reachable without a proxy.
- **`TRUST_PROXY_HEADER=1` on logto** — Logto's own switch of the same name,
  already set in compose.
- **`PORT`** — tells Railway which port to health-check and route to.
- **`CORS_ALLOWED_ORIGINS` on api** — the web app's exact origin, no
  trailing slash. Without it every request the web app makes is blocked by
  the browser. The PowerSync service already allows any origin.
- **No `OIDC_FETCH_BASE`** — the api reaches Logto at its public address,
  which is also what the issuer is checked against.

## 3. Domains

Under each service's **Settings → Networking**:

| Service   | Domain                  | Target port |
| --------- | ----------------------- | ----------- |
| logto     | `auth.knorky.com`       | 3001        |
| logto     | `auth-admin.knorky.com` | 3002        |
| api       | `api.knorky.com`        | 8080        |
| powersync | `sync.knorky.com`       | 8080        |
| web       | `app.knorky.com`        | 8080        |

Railway terminates HTTPS at its edge; each service speaks plain HTTP inside.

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

## 5. Configure Logto

Follow [logto-setup.md](logto-setup.md) at `https://auth-admin.knorky.com`,
with the production addresses:

- the **API resource** identifier is `https://api.knorky.com` — exactly
  `API_RESOURCE`, no trailing slash;
- the redirect URI stays `http://127.0.0.1:3737/callback` (that is on the
  user's own machine, not on Railway);
- set up an email connector, or nobody can receive a sign-in code.

The web app needs an application of its own in Logto — a single-page app,
not the desktop's native one. Create it as described under "The web app" in
[logto-setup.md](logto-setup.md), with the redirect URI
`https://app.knorky.com/auth/callback`, and put its App ID in the web
service's `VITE_KNORKY_CLIENT_ID`.

Once it works, consider removing the `auth-admin.knorky.com` domain. The
admin console needs no public address between setup sessions; add the domain
back when you need it.

## 6. Point the app at it

Either per install — **Settings → Account → Use my own server** with
`https://auth.knorky.com/oidc`, the Logto application ID, and
`https://api.knorky.com` — or bake it into a release build:

```sh
VITE_KNORKY_LOGIN_URL=https://auth.knorky.com/oidc \
VITE_KNORKY_CLIENT_ID=<Logto app ID> \
VITE_KNORKY_API_URL=https://api.knorky.com \
pnpm tauri build
```

## Adding the web app to a running deployment

A deployment set up before the web app existed has four services and no
CORS setting. Add the web app in this order, so that each step finds what it
needs:

1. **api: set `CORS_ALLOWED_ORIGINS=https://app.knorky.com`** and deploy an
   api build that reads it (any build from after the web app was added). If
   the deployment shows **Needs approval**, approve it under the service's
   **Deployments**. Check it from your own machine:

   ```sh
   curl -si -X OPTIONS https://api.knorky.com/health \
     -H 'Origin: https://app.knorky.com' \
     -H 'Access-Control-Request-Method: GET' | grep -i access-control-allow-origin
   ```

   It must print `access-control-allow-origin: https://app.knorky.com`.

2. **Logto: create the web app's application**, as in step 5. Note its App
   ID.
3. **web: create the service** with the settings from step 1, the variables
   from step 2 (its App ID in `VITE_KNORKY_CLIENT_ID`) and the domain from
   step 3. Create the DNS record Railway shows for `app.knorky.com`.
4. **Check it:** open `https://app.knorky.com`, sign in under **Settings →
   Account**, and create a client. It must appear in a second browser, or on
   the desktop app signed in to the same account.

Nothing changes for desktop installs: they keep signing in and syncing as
before.

## Things that will bite

- **Never delete the postgres volume.** It holds every account and every
  synced row.
- **Removing the powersync service for good?** Drop its replication slot first
  (see the end of [self-hosting.md](self-hosting.md)); run the SQL through
  `railway connect postgres`. An abandoned slot keeps Postgres's write-ahead
  log forever and fills the volume.
- **Redeploying postgres restarts the database.** Its watch patterns limit
  that to changes under `deploy/railway/postgres/` and `docker/postgres-init/`.
- **A web app built before its variables were set** has no service address
  built in: **Settings → Account** says so and offers only "use my own
  server". Set the `VITE_` variables, then redeploy the web service.
- **The init script only runs on an empty volume**, as in compose. A database
  added to it later must be created by hand on an existing deployment.
