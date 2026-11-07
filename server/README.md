# sync-api

The sync service: verifies the Logto sign-in, mints PowerSync tokens, applies
uploaded changes to Postgres, and reads the change log back. See
[`docs/sync.md`](../docs/sync.md) for how sync works, including the "Upload
protocol" and the "Conflict rules".

## Running it

```sh
cargo run                 # same as `cargo run -- serve`
cargo run -- gen-key      # prints a fresh SYNC_SIGNING_KEY on stdout
cargo run -- gen-secret   # prints a fresh INTEGRATION_KEY_SECRET on stdout
cargo run -- healthcheck  # exit 0 if 127.0.0.1:8080/health answers 200; the container healthcheck
```

Debug builds also have `mint-dev-token <sub>`, which prints a PowerSync token
for `sub` signed with `SYNC_SIGNING_KEY`, for poking at PowerSync without a
Logto sign-in.

`serve` runs pending migrations against `DATABASE_URL` and then listens on
`BIND`. It refuses to start if a required environment variable is missing,
naming the variable in the error.

Inside `docker compose` (see the repo root `docker-compose.yml`), this is the
`api` service.

## Testing

Tests run against the Postgres started by `docker compose` (service
`knorky-postgres-1`), not a separate test database server. Only
`tests/schema_consistency.rs` uses `#[sqlx::test]`'s throwaway
database-per-test; every other test writes uniquely-named rows (see
`tests/common/mod.rs`'s `unique_user_id`) straight into the shared `postgres`
database and never cleans them up — row-count assertions must not assume the
database starts empty.

```sh
DATABASE_URL=postgres://knorky:<POSTGRES_PASSWORD>@127.0.0.1:5432/postgres cargo test
```

`<POSTGRES_PASSWORD>` is the value of `POSTGRES_PASSWORD` in the repo's
`.env` (gitignored, never commit it). The `knorky` user is Postgres's
superuser in this compose setup, which is what lets it create and drop
databases on demand.

```sh
cargo clippy --all-targets -- -D warnings
```

## Queries and `.sqlx/`

Static SQL goes through sqlx's compile-time-checked macros (`query!`,
`query_as!`, `query_scalar!`). Their SQL is checked against a real
database: the one in `DATABASE_URL` if set, or else the query data
committed in `.sqlx/`. CI, the Docker image and the desktop crate (which
builds this one for its tests) always use `.sqlx/`. `SQLX_OFFLINE=true`
makes a local build use it too, e.g. when `DATABASE_URL` points to a
database without the migrations yet. SQL built at runtime from a table or
column name (`src/apply/write.rs` and friends) cannot use the macros and
stays on `sqlx::query(AssertSqlSafe(..))`.

After adding or changing a macro query, regenerate `.sqlx/` against a
migrated database and commit the result. This needs `sqlx-cli` 0.9
(`cargo install sqlx-cli --version 0.9.0 --no-default-features --features postgres,rustls --locked`):

```sh
export DATABASE_URL=postgres://knorky:<POSTGRES_PASSWORD>@127.0.0.1:5432/sqlx_prepare
sqlx database create
sqlx migrate run --source migrations
cargo sqlx prepare -- --all-targets
```

CI runs `cargo sqlx prepare --check -- --all-targets` and fails when `.sqlx/`
is out of date.

## Environment variables

| Variable                 | What it is for                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`           | The Postgres connection the service writes to.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `BIND`                   | The address the HTTP server listens on. Defaults to `0.0.0.0:8080`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `OIDC_ISSUER`            | The Logto issuer that signs access tokens; compared verbatim against the token's `iss`.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `OIDC_FETCH_BASE`        | Optional. Replaces the issuer's origin when _fetching_ Logto's discovery document and JWKS — `iss` is still checked against `OIDC_ISSUER`. Needed inside docker compose, where the service reaches Logto by its service name.                                                                                                                                                                                                                                                                                                              |
| `API_RESOURCE`           | The audience Logto access tokens must carry.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SYNC_SIGNING_KEY`       | A base64-encoded PKCS#8 PEM P-256 private key. Signs the PowerSync tokens this service mints. Generate one with `cargo run -- gen-key`.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `POWERSYNC_PUBLIC_URL`   | The PowerSync endpoint returned to clients in `GET /sync/token`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `POWERSYNC_AUDIENCE`     | The `aud` claim minted PowerSync tokens carry; must match `docker/powersync/service.yaml`. Defaults to `powersync`.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `TRUST_PROXY_HEADER`     | Optional, `1`/`true` or `0`/`false` (default). Rate-limits by the client address a reverse proxy forwards (`X-Forwarded-For`) instead of the TCP peer. Turn it on only behind a proxy that sets that header itself, such as Railway's edge; anywhere else a client could forge it to dodge the limit.                                                                                                                                                                                                                                      |
| `CORS_ALLOWED_ORIGINS`   | Optional. Comma-separated web origins a browser may call the API from, e.g. `https://app.example.com` — the web app's own address. Each must be an exact origin: no path, no trailing slash. Unset allows none; the desktop app needs no CORS. The first one is also where client share links point (`<origin>/share#<token>`); unset, no links can be made.                                                                                                                                                                               |
| `INTEGRATION_KEY_SECRET` | Optional. Base64 of 32 random bytes (`cargo run -- gen-secret`). Seals, with AES-256-GCM, the Linear and GitHub tokens users store in their account, which the apps then call those services with through `/integrations/*`. Also seals client share-link tokens so their owner can copy a link again. Unset or empty, those endpoints and `/account/share-links` answer `503`. Changing it makes every stored key unreadable: users enter theirs again, and share links still work but are listed without their address until made again. |
| `LINEAR_API_URL`         | Optional. Linear's GraphQL endpoint; defaults to `https://api.linear.app/graphql`. Tests point it at a stand-in.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `GITHUB_API_URL`         | Optional. GitHub's REST API; defaults to `https://api.github.com`. Tests point it at a stand-in.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `MCP_RESOURCE`           | Optional. The MCP endpoint's address for AI assistants, e.g. `https://api.example.com/mcp`. Also the audience of the tokens AI clients bring, so it must equal the Logto API resource identifier exactly. Unset turns the endpoint off.                                                                                                                                                                                                                                                                                                    |
| `DEFAULT_CAPABILITIES`   | Optional. The capabilities an account has until some are set for it, as a JSON document of limits and features (`null` is no limit). A malformed one stops the service at startup. Unset or empty means no limits and every feature.                                                                                                                                                                                                                                                                                                       |
| `CAPABILITIES_CLIENT_ID` | Optional. The Logto machine-to-machine app allowed to set account capabilities. Unset, they cannot be changed.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `ACCOUNT_UPGRADE_URL`    | Optional. An http(s) address where a person on limited capabilities can get more, handed to the apps in `GET /account`. Unset sends none.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ACCOUNT_MANAGE_URL`     | Optional. An http(s) address where a person manages their account plan, handed to the apps in `GET /account`. Unset sends none.                                                                                                                                                                                                                                                                                                                                                                                                            |

## Client share links

`/account/share-links` makes public, read-only links to a client: up to ten
each, every one with a label and the sections its page shows (live work, the
month's tasks, monthly goals). `GET /share` answers the page a link opens,
with only those sections. The token follows `#` in the link, so it never
reaches a server log; the page sends it as a bearer token. Deleting a client
deletes its links.

The page is the web app's `/share`, and it asks the API address that web app
was built with (`VITE_KNORKY_API_URL`). So a server's links only work on a web app
built for that server: a self-hosted server lists its own web app first in
`CORS_ALLOWED_ORIGINS`, not the hosted one.
