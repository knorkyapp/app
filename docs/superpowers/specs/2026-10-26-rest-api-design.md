# REST API — design

Date: 2026-10-26. Status: draft for the owner's review.

## Goal

A REST API on the data server, at `https://api.knorky.com/api/v1/`, that can
do everything the MCP server can do today. Scripts, automation tools and AI
assistants call it with an API key the user creates in the app's settings.

The MCP server stays, but it becomes a thin layer on top of the same
operations the REST API uses. The owner may drop the MCP later; nothing else
may depend on it then.

Finished means:

1. A signed-in user on a paid plan creates an API key in Settings → Account,
   with a name and an expiry, and sees the key exactly once.
2. A script calls `https://api.knorky.com/api/v1/...` with that key and can do
   all 20 things the MCP tools do today.
3. The MCP tools call the same operations as the REST handlers.
4. REST and MCP both work only for accounts whose plan includes the feature
   `api`.

### Why

AI assistants and scripts understand plain REST well, and REST works from any
language, from `curl`, Zapier or n8n. The MCP code already holds every rule
(about 4,700 lines of Rust plus tests); a second copy is what this design must
avoid.

## Non-goals

- A local REST server in the desktop app. Dropped: it would copy the rules a
  third time and only work while the app runs.
- Logto personal access tokens as the key. Checked and dropped: only a Logto
  admin can create them (Management API, no Account API route in Logto
  1.43.0), so the data server would need admin rights over every Logto user,
  and every caller would need an extra token-exchange step.
- Read-only keys, per-key scopes, webhooks, new operations the MCP does not
  have (creating clients, projects, tags), and MCP prompts as REST.
- Changing what any operation does. The REST API returns what the MCP tool
  returns today.

## Anti-goals

- Two copies of an operation's rules. If REST and MCP can disagree about what
  "start timer" does, the design has failed.
- A key that can make more keys. A leaked key must not be able to mint
  replacements or lock the user out.
- A key in a log, a URL, an error, or the database in plain text.

## Constraints

- Everything is product code in this repository (AGPL). The billing service
  that gives paid plans the `api` feature is separate and only changes its
  plan list.
- Applied migrations never change; the key table is a new
  `server/migrations/0013_*.sql`.
- Writes go through the existing write path (`apply_op` through `Writer`), so
  plan limits, ownership, the change log and sync to every device work as
  they do for MCP writes today.
- Every word the app shows is translated (English and German).
- `cargo test` in `server/` and `src-tauri/`, and `pnpm test`, `pnpm lint`,
  `pnpm build` pass.

## Decisions

### Owner's decisions

- REST at `https://api.knorky.com/api/v1/`, on the data server.
- REST can do everything the MCP can today.
- The MCP uses the REST layer underneath: the same methods, in the same
  process (not HTTP calls to itself).
- Own API keys, not Logto's. Prefix `kny_`.
- Keys have an expiry the user picks when creating them.
- API keys are created in the app's user settings.
- REST and MCP are for paid plans only.

### Calls made in design (the owner can overrule)

- **One shared layer, `server/src/ops/`.** The rule modules move out of
  `server/src/mcp/` into `ops`: `reads`, `tasks`, `timers`, `breaks`,
  `entries`, `totals`, `goals`, `earnings`, `daylog`, `workdays`, `clock`,
  `writes`, `banker`, the per-user rate limits and the error type. The
  argument structs now in `mcp/server.rs` (`ListClients`, `CreateTask`,
  `StartTimer`, …) move to `ops` too, so REST and MCP share them. `mcp/`
  keeps only what is MCP: the tool definitions, its auth gate, metadata and
  prompts. `rest/` is new and holds the handlers. `ops` depends on neither.
  Moving files keeps git history readable: move first, change after.
- **REST is always on; MCP stays optional.** Today the banker and the
  per-user limits exist only when `MCP_RESOURCE` is set. They move to
  `AppState` and run on every deployment; `/api/v1` needs no setting. MCP
  keeps `MCP_RESOURCE` as its switch. The OpenAPI document names its server
  as the relative `/api/v1`, and the settings block builds the address from
  the API address the app already knows, so no new setting is needed.
- **Who did it: one pseudo-device per channel.** Today every MCP write carries
  the device id `ai-assistant`; the app shows "via AI assistant" for it. REST
  writes carry a new id, `api`. Every `ops` function that writes takes the
  channel (`Channel::Assistant` or `Channel::Api`) and writes its device id.
  The banker banks running timers of both pseudo-devices. "A break this
  channel started brings back the timers it stopped" works per channel. The
  app labels `api` as "via API" (`src/sync/assistant.ts`, and the test that
  keeps the ids equal covers the new one).

  This changes two answers on purpose, for both channels: `started_by` in
  the running timers gains the value `"api"` beside `"ai_assistant"` and
  `"app"`, and `end_break` on a break the other channel started says which
  one started it. Every other answer stays as it is.

- **Errors.** The shared error type gains a `PaidPlan` case, so "needs a paid
  plan" is not a generic refusal. REST maps them:

  | Case          | Status | Body                                                               |
  | ------------- | ------ | ------------------------------------------------------------------ |
  | `NotFound`    | 404    | `{"error": "No task with that id in your account."}`               |
  | `Refused`     | 422    | `{"error": "<the sentence>"}`                                      |
  | `PaidPlan`    | 402    | `{"error": "needs a paid plan"}`                                   |
  | `Database`    | 500    | `{"error": "Could not complete that; please try again."}` (logged) |
  | bad arguments | 400    | `{"error": "<what is wrong>"}`                                     |

  The `{"error": "..."}` shape is the one every other route of the server
  already uses. A success returns the operation's JSON as the body, with no
  envelope.

- **Routes.** Resource-style, one per MCP tool. Parameters keep the MCP
  tools' names (snake_case) and rules; `GET` takes them as query parameters,
  the others as a JSON body.

  | MCP tool             | REST                                                   |
  | -------------------- | ------------------------------------------------------ |
  | `list_clients`       | `GET /api/v1/clients`                                  |
  | `list_projects`      | `GET /api/v1/projects`                                 |
  | `list_tasks`         | `GET /api/v1/tasks`                                    |
  | `create_task`        | `POST /api/v1/tasks`                                   |
  | `rename_task`        | `PATCH /api/v1/tasks/{task_id}` with `{"title"}`       |
  | `set_task_done`      | `PATCH /api/v1/tasks/{task_id}` with `{"done"}`        |
  | `get_running_timers` | `GET /api/v1/timers`                                   |
  | `start_timer`        | `POST /api/v1/timers`                                  |
  | `stop_timer`         | `POST /api/v1/timers/{task_id}/stop`                   |
  | `stop_all_timers`    | `POST /api/v1/timers/stop`                             |
  | `start_break`        | `POST /api/v1/break`                                   |
  | `end_break`          | `DELETE /api/v1/break` (`?resume=false` to not resume) |
  | `get_time_totals`    | `GET /api/v1/reports/totals`                           |
  | `get_goal_progress`  | `GET /api/v1/reports/goals`                            |
  | `get_earnings`       | `GET /api/v1/reports/earnings`                         |
  | `get_day_log`        | `GET /api/v1/entries`                                  |
  | `add_time_entry`     | `POST /api/v1/entries`                                 |
  | `update_time_entry`  | `PATCH /api/v1/entries/{entry_id}`                     |
  | `delete_time_entry`  | `DELETE /api/v1/entries/{entry_id}`                    |
  | `set_working_day`    | `PUT /api/v1/working-days/{date}` with `{"working"}`   |

  A `PATCH /tasks/{id}` with both `title` and `done` applies both, title
  first; with neither it is a 400.

- **OpenAPI.** `GET /api/v1/openapi.json` (no key needed) describes every
  route, its parameters and its errors. Request schemas come from the same
  `schemars` structs the MCP tools use, so they cannot drift. Responses are
  described in prose plus an example each; typed response schemas are a
  follow-up. A test fails when a route is missing from the document.
- **Who may call `/api/v1`.** `Authorization: Bearer <key>` with an API key,
  or a Logto access token for `API_RESOURCE` (what the apps already hold, so
  the web app could use the API later). Then the account must have the `api`
  feature, else 402. Per-user rate limit, as MCP has (10/s, burst 60), plus
  the per-IP limit for missing or wrong keys. `/api/v1` sends no CORS headers
  beyond the web app's own origin, like the other routes.
- **MCP's paid check.** The MCP sign-in keeps working on every plan; each
  tool call on an account without `api` answers the tool error "needs a paid
  plan", so the assistant can tell the user why.

### API keys

- **Format:** `kny_` and 40 random characters from `[A-Za-z0-9]` (about 238
  bits), made with the operating system's random source.
- **Storage:** a new table `api_keys`:

  | Column         | Type              | Note                                                                |
  | -------------- | ----------------- | ------------------------------------------------------------------- |
  | `id`           | text (uuid)       | primary key                                                         |
  | `user_id`      | text              | the Logto `sub`                                                     |
  | `name`         | text              | 1–100 characters, the user's label                                  |
  | `key_hash`     | bytea             | SHA-256 of the whole key, unique                                    |
  | `prefix`       | text              | the first 8 characters after `kny_`, to recognise a key in the list |
  | `created_at`   | timestamptz       |                                                                     |
  | `expires_at`   | timestamptz, null | null means never                                                    |
  | `last_used_at` | timestamptz, null | written at most once a minute per key                               |

  SHA-256 without salt is enough: the key is random and long, so there is
  nothing to guess. Revoking deletes the row. At most 25 keys per account.

- **Expiry:** the user picks 30 days, 90 days, 1 year or never; default 90
  days. An expired key answers 401 `{"error": "this API key has expired"}`.
  Expired rows stay listed (marked expired) until the user deletes them.
- **Managing keys** uses the user's normal sign-in, never a key, so a leaked
  key cannot make or remove keys:
  - `GET /account/api-keys`: the list, without hashes.
  - `POST /account/api-keys` with `{"name", "expires_in_days"}` (30, 90, 365
    or null): the new key's row plus the key itself, once. Refused with 402
    without the `api` feature.
  - `DELETE /account/api-keys/{id}`: revoke.
- **"Delete all my data"** (`DELETE /sync/data`) keeps the keys, as it keeps
  the integration keys and the capabilities: they are not synced data. The
  server has no account deletion; keys go when one exists. (Call made in
  design.)

### Plans

- A new known feature, `api`, in `server/src/capabilities` (beside
  `client-share`). An account without capabilities stored gets the server's
  default; with `DEFAULT_CAPABILITIES` unset that is every feature, so every
  account has the API until a Free default is set. `docs/capabilities.md`
  lists it.
- The billing service gives Plus and Pro the `api` feature. That is a change
  to its plan list, outside this repository.
- **Order of release:** the server first (it must know `api` before billing
  may send it, since unknown features are refused), then billing. Production
  had no stored capabilities on 2026-10-26, so no account loses anything in
  between; if one appears before release, billing pushes it again after its
  update.

### The settings page

In Settings → Account, while signed in, a new "API keys" block under the AI
assistant block (its own component, `AccountApiKeys.vue`, and a composable
for the calls):

- The list: name, the prefix (`kny_AbCdEfGh…`), created, last used, expires
  (or "expired"), and a "Revoke" button with a confirmation.
- "New key": a name field and the expiry choice. After creating, a dialog
  shows the key with a copy button and the warning that it is shown only
  once.
- On an account without the feature (a 402 from the list), the block shows a
  short "available on paid plans" note instead.
- The API's address and a link to the OpenAPI document.
- The desktop app reaches `/account/api-keys` through Rust like
  `/integrations/*` (the path allowlist in `src-tauri/src/sync/http.rs`
  grows by exactly this prefix, and the `PATCH`-less method list stays as
  is).
- A CHANGELOG line under "Unreleased".

### Documentation

- `docs/rest-api.md`: what the API is, how to make a key, one `curl` example
  per area, errors, limits, the OpenAPI address.
- `docs/ai-assistant.md` and `docs/capabilities.md` updated.

## Left to the builder

- How `ops` functions take the channel (an argument, or a small context
  struct with pool, columns, default capabilities, user and channel).
- How request structs are shared between MCP and REST where a parameter moves
  from the body into the path (`task_id`, `entry_id`, `date`).
- The OpenAPI generator: hand-assembled from `schemars` schemas or a crate;
  the test that every route is documented is required either way.
- How the rate limiter is shared with MCP's.

## Testing

- Every REST route: success, 401 without or with a wrong key, 401 for an
  expired key, 402 without `api`, 404 for another user's id, 400 for bad
  arguments; writes appear in the change log with device `api`.
- The existing `server/tests/mcp_*.rs` still pass, changed only where the
  two answers above change, plus the paid check on a tool call.
- Keys: created key works, revoked key fails, list never contains a hash or a
  key, a key cannot call `/account/api-keys`, more than 25 is refused, the
  key never appears in logs (request spans log no headers already).
- The OpenAPI test above.
- App: the block's states (list, empty, creating, shown-once dialog, revoke,
  paid-plan note, error), in both languages; the responsive audit at phone
  width.
