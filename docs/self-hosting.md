# Running the sync backend yourself

**Most people do not need this page.** Knorky ships pointed at the hosted
service: open Settings → Account, press _Sign in or create an account_, and
that is the whole setup. Knorky also works offline forever without any account
at all.

This page is for running the backend yourself. If you do, you run **both**
halves — the login server and the data server. There is no arrangement where
you use the hosted login with your own data server; the two are configured
against each other.

To run it on Railway instead of your own machine, see
[deploy-railway.md](deploy-railway.md).

See also [how sync works](sync.md). Building the app itself from source needs
a few tools beyond Rust and Node; see [building.md](building.md).

`docker-compose.yml` runs all of it, four services in one `docker compose up`:
**postgres** (Postgres 17 with `wal_level = logical`), **logto** (accounts),
**api** (the Rust write API in `server/`) and **powersync** (the sync service
that replicates Postgres out to devices). None of them is optional for sync;
an install that never signs in needs none of them.

## Start it

```sh
cp .env.example .env     # then set POSTGRES_PASSWORD and SYNC_SIGNING_KEY
docker compose up -d --build
```

Compose refuses to start without `POSTGRES_PASSWORD`, rather than defaulting to
something guessable. Everything binds to `127.0.0.1` only.

`SYNC_SIGNING_KEY` is the ES256 private key the API signs PowerSync tokens
with; PowerSync verifies them against the API's `/.well-known/jwks.json`. It is
required by the `api` binary, not by compose, so without it `postgres` and
`logto` still start. `api` exits with a message naming the variable and, being
`restart: unless-stopped`, keeps restarting (see `docker compose logs api`).
`powersync` waits for `api` to be healthy, so it does not start either. Generate
a key once the image is built, then start the stack again:

```sh
docker compose build api
docker compose run --rm api gen-key    # paste the output into .env as SYNC_SIGNING_KEY
docker compose up -d
```

To use Linear and GitHub in the web app, also set `INTEGRATION_KEY_SECRET`. A
browser has no OS keychain, so each user's token is kept by the API, sealed
with this secret, and the API calls Linear or GitHub for them. A signed-in
desktop app asks, when a token is saved, whether to keep it on that device (in
the OS keychain) or in the account, where every device the user signs in on
can use it. Without the secret the web app cannot use either service, and the
desktop app keeps its tokens in the OS keychain only.

```sh
docker compose run --rm api gen-secret # paste the output into .env as INTEGRATION_KEY_SECRET
```

| Service             | URL                   | What it is                                                                                                   |
| ------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------ |
| Logto               | http://localhost:3001 | The OIDC endpoint the app talks to                                                                           |
| Logto admin console | http://localhost:3002 | Where you configure it                                                                                       |
| Postgres            | `127.0.0.1:5432`      | Databases `logto`, `knorky`, `powersync`                                                                     |
| Rust API            | http://localhost:8080 | Mints PowerSync tokens, applies uploads. Also the OAuth resource identifier registered in Logto — see below. |
| PowerSync           | http://localhost:8090 | Replicates `knorky` out to devices over `/sync/stream`                                                       |

Ports 8080 (API) and 8090 (PowerSync) are on purpose: PowerSync listens on 8080
inside its container, but 8080 on the host is the API's, and it is also the
OAuth resource identifier registered in Logto. Override with `API_PORT` and
`POWERSYNC_PORT` in `.env` — and if you move the API, change the resource
identifier in Logto and the data server in the app to match.

The first visit to the admin console asks you to create an admin account. That
is a one-time manual step: Logto's CLI can seed its schema but cannot create
applications, so the configuration below is done by hand.

## Configure Logto

[logto-setup.md](logto-setup.md) is the step-by-step walkthrough, with the
traps called out where they happen and a troubleshooting section keyed on the
exact error messages. The summary below is the same thing in brief.

1. **Applications → Create → Native.** Call it `Knorky Desktop`. Set the
   redirect URI to `http://127.0.0.1:3737/callback` — see the note on ports
   below, and use the IP literal, not `localhost`.
2. **API resources → Create.** Set the identifier to **your data server's
   address**, exactly — `http://localhost:8080` for a local setup, with no
   trailing slash. Knorky derives the resource indicator from that address
   rather than asking for it twice, so the two must match character for
   character. Without a requested resource Logto issues an opaque token that
   the Rust service cannot verify on its own; this step is not optional.
3. **Connectors → Email.** Passwordless sign-in is a **six-digit code**, not a
   magic link. Logto has no magic link; this is a known trade-off.
4. **Connectors → Google, GitHub** if wanted. Each is a client id and secret.
5. Raise the refresh token lifetime to **90 days** (Logto's ceiling is 180),
   and make sure the app requests `offline_access`. Without that scope the
   refresh token is bound to the user session, which expires after 14 days no
   matter what the lifetime says.

## Three things verified against Logto 1.43.0

These were checked against a running instance on 2026-09-27. Two of them
shape how the app's sign-in works.

### The loopback port floats — use port 0

With `http://127.0.0.1:3737/callback` registered, the authorization endpoint
accepted every one of these:

| `redirect_uri` sent               | Result                           |
| --------------------------------- | -------------------------------- |
| `http://127.0.0.1:3737/callback`  | accepted                         |
| `http://127.0.0.1:54321/callback` | **accepted**                     |
| `http://127.0.0.1:0/callback`     | **accepted**                     |
| `http://localhost:3737/callback`  | rejected, `invalid_redirect_uri` |
| `http://127.0.0.1:3737/other`     | rejected, `invalid_redirect_uri` |
| `http://evil.example/callback`    | rejected, `invalid_redirect_uri` |

So Logto implements RFC 8252 §7.3: for a loopback **IP literal** the port is
ignored, while host and path must match exactly. The desktop app can bind port
0, let the operating system pick a free one, and hand that back — no fixed
port, and no custom URI scheme.

**Register the IP, not the hostname.** `localhost` is matched literally and
gets no port exemption.

### The post-logout redirect does _not_ float

Same app, same loopback address, opposite behaviour:

| `post_logout_redirect_uri` sent     | Result       |
| ----------------------------------- | ------------ |
| `http://127.0.0.1:3737/signed-out`  | accepted     |
| `http://127.0.0.1:54321/signed-out` | **rejected** |
| `http://localhost:3737/signed-out`  | rejected     |

There is no loopback exception on this one. Since the sign-in port floats, the
sign-out port cannot be known in advance, so a browser round-trip for sign-out
does not work.

**Knorky does not use the end-session endpoint.** Signing out revokes the
refresh token at `/oidc/token/revocation` and drops the local tokens. The
browser's own Logto session is not the app's session, and leaving it alone is
the correct behaviour for a desktop app anyway.

### The signing algorithm is ES384, not RS256

A self-hosted Logto seeds a P-384 elliptic-curve key:

```
id_token_signing_alg_values_supported  ["ES384"]
jwks  kty=EC crv=P-384 alg=ES384
```

Logto's own Rust example hardcodes RS256 and fails against this. Neither side
of Knorky hardcodes it: the desktop app takes the ID token's algorithm from the
discovery document, and the sync API takes an access token's from the matching
key in the key set. The key set is fetched from `jwks_uri`, cached by key id,
and refreshed when an unknown key id appears.

## Point the app at it

In Knorky: **Settings → Account → Use my own server**. It is collapsed by
default, because almost nobody needs it.

Tick **Use my own server**, then fill in three things:

| Field          | What to put                                              |
| -------------- | -------------------------------------------------------- |
| Login server   | `http://localhost:3001/oidc` — **including the `/oidc`** |
| Application ID | The Native application's ID, from step 1                 |
| Data server    | `http://localhost:8080` — your API                       |

The login server field wants the **issuer URL**, not the host. Logto serves its
OIDC provider under `/oidc`, so its issuer is `http://localhost:3001/oidc`.
Knorky reads everything else — endpoints, signing algorithm, key set — from the
provider's own discovery document.

There is no separate "API resource" field. The resource indicator the token is
issued for **is** the data server's address, which is why step 2 says to
register exactly that string. They are two different kinds of thing — one is
where requests go, the other is a name that is never fetched — but they always
hold the same value, and two fields that must match is one field too many.

Save, then **Sign in** — your browser opens, and the app is signed in when you
come back. The hint under the button names the server it will use, so you can
tell at a glance that it is yours and not the hosted one.

The section is desktop-only. A browser tab has no loopback listener and no
credential store, so it says so rather than offering a button that cannot work.

**Check connection** proves the session is still good rather than only that one
was stored, and rotates the refresh token. A refusal signs you out here; being
offline does not.

## Using a provider other than Logto

Nothing in Knorky's sign-in is tied to Logto. It speaks plain OpenID Connect:
Authorization Code with PKCE, a discovery document, a JSON key set, and a
refresh token. Every endpoint and the signing algorithm are read from the
provider rather than assumed. So Keycloak, Authentik, Zitadel or a cloud
provider should work — put their issuer URL in the login server field.

`docker-compose.yml` ships Logto because something has to be the default, and
Logto is MPL-2.0 with a prebuilt login UI and social connectors you configure
by pasting a client id.

**One thing to check before you commit to a provider.** Knorky asks for a token
scoped to your data server using the `resource` parameter (RFC 8707). Without
it the provider issues an opaque token that the data server cannot verify on
its own. Not every provider implements `resource`; some use a non-standard
`audience` parameter instead, and Knorky does not send that today.

**Only Logto has actually been tested.** The rest follows from the standard, and
standards-compliance is not the same as having tried it. If you get another
provider working, or find one that does not, please say so.

### Building your own release

If you build Knorky from source for yourself, you can bake your addresses in
and never touch the advanced section at all:

```sh
VITE_KNORKY_LOGIN_URL=https://auth.example.com/oidc \
VITE_KNORKY_CLIENT_ID=abc123 \
VITE_KNORKY_API_URL=https://api.example.com \
pnpm build
```

All three or none. A build without them signs in to the hosted service,
whose addresses are built in (`src/config/hosted.ts`). A build with only some
of them offers only "use my own server", because a half-configured build
fails later and much less clearly.

Client and project share links need such a build. A link opens the `/share` page of the
web app your server lists first in `CORS_ALLOWED_ORIGINS`, and that page asks
the API address the web app was built with. The hosted web app asks the
hosted server, so it cannot show your server's links.

A build for your own server sends no usage statistics or error reports, and
Settings → General does not offer them. To collect them in a PostHog project
of your own, add its project token, and its address outside the EU:

```sh
VITE_KNORKY_POSTHOG_KEY=phc_... \
VITE_KNORKY_POSTHOG_HOST=https://us.i.posthog.com \
pnpm build
```

Each person still switches them on for themselves; both start off.

## Capabilities and limits

Your server has no limits: every account may have any number of workspaces,
clients, projects and tasks, and every feature. Nothing needs setting.

To run with limits, say what an account has until you set something else for
it. Put it in `.env`, as one line in single quotes (compose takes the quoted
text as it stands), and run `docker compose up -d` again:

```sh
DEFAULT_CAPABILITIES='{"version":1,"label":"Free","limits":{"workspaces":1,"clients":3,"projects":10,"tasks":null},"features":[]}'
```

`null` is no limit. A mistake in the document stops the server at startup,
rather than quietly limiting or freeing everyone. To give single accounts
other capabilities, create a Logto machine-to-machine application and put its
application ID in `CAPABILITIES_CLIENT_ID` in `.env`; it can then set an
account's capabilities over HTTP. `ACCOUNT_UPGRADE_URL` and
`ACCOUNT_MANAGE_URL` (also in `.env`) hand your own pages to the app, in
`GET /account`.

To let people delete their account, sign-in included, give the server a Logto
app for that: see "Deleting accounts" in [logto-setup.md](logto-setup.md).

The document, the route, what the limits do to an account that has more than it
may and the exact scopes are in [capabilities.md](capabilities.md).

## Check that it works

Two suites talk to the running stack.

`scripts/e2e-sync.ps1` runs the two-device end-to-end test
(`src-tauri/tests/sync_two_devices.rs`) against the compose stack: two real
databases, the real connector, the real PowerSync. It needs the stack up and
`POSTGRES_PASSWORD` in `.env`. While it runs, PowerSync is briefly pointed at
the test's own in-process API (`docker/e2e/compose.e2e.yml`); the script puts
it back on `docker-compose.yml` when it finishes, fails or is interrupted.

```powershell
docker compose up -d --build
pwsh scripts/e2e-sync.ps1
```

The part that needs a person — signing in through the browser — is not
scripted; see "First sign-in" in [sync.md](sync.md).

## Stop it

```sh
docker compose down          # keeps the data
docker compose down -v       # deletes it, including every account
```

**If you are stopping PowerSync for good** (not just restarting it), drop its
replication slot first. An inactive slot makes Postgres keep its
write-ahead log forever, and the disk fills:

```sh
docker compose exec postgres psql -U "$POSTGRES_USER" -d knorky -c \
  "SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name LIKE 'powersync%';"
```

A normal `docker compose down`/`up` cycle does not need this — the slot is
just idle until PowerSync reconnects, and changing the rules file retires
the old slot by itself. Only a permanent stop leaves one behind.
