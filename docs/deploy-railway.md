# Deploying the sync backend to Railway

The same four services as `docker-compose.yml` — **postgres**, **logto**,
**api**, **powersync** — as four Railway services in one project, each built
from this repository. The per-service files live in `deploy/railway/`; this
page is everything that cannot live in a file: service settings, variables,
domains, and the Logto setup.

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

Add them under Railway → service → Settings → Networking → Custom Domain,
and create the DNS records Railway shows you. Railway's generated
`*.up.railway.app` names work too, but they tie the issuer to Railway
forever.

## 1. Create the project and services

Push this repository to GitHub, then in Railway: **New project → Empty
project**. Add four services with **+ Create → GitHub Repo**, all pointing at
this repository, and rename them **exactly** `postgres`, `logto`, `api`,
`powersync` — the variables below reference them by name.

For each service, under **Settings**:

| Service   | Root Directory        | Config file path                         |
| --------- | --------------------- | ---------------------------------------- |
| postgres  | _(empty — repo root)_ | `/deploy/railway/postgres/railway.json`  |
| logto     | _(empty — repo root)_ | `/deploy/railway/logto/railway.json`     |
| api       | `/server`             | `/deploy/railway/api/railway.json`       |
| powersync | _(empty — repo root)_ | `/deploy/railway/powersync/railway.json` |

The config file path is always from the repo root, whatever the root
directory is. The api is the only one built from `server/` — its existing
`Dockerfile` is used unchanged.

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
```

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

## Things that will bite

- **Never delete the postgres volume.** It holds every account and every
  synced row.
- **Removing the powersync service for good?** Drop its replication slot first
  (see the end of [self-hosting.md](self-hosting.md)); run the SQL through
  `railway connect postgres`. An abandoned slot keeps Postgres's write-ahead
  log forever and fills the volume.
- **Redeploying postgres restarts the database.** Its watch patterns limit
  that to changes under `deploy/railway/postgres/` and `docker/postgres-init/`.
- **The init script only runs on an empty volume**, as in compose. A database
  added to it later must be created by hand on an existing deployment.
