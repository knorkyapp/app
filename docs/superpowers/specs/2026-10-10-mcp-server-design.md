# Hosted MCP server — design

Date: 2026-10-10. Status: approved overnight by the owner's proxy (see
[Decisions made overnight](#decisions-made-overnight)); for the owner's review.

## Goal

Let an AI client — Claude on claude.ai, Claude Desktop, the Claude apps, Claude
Code — work with a user's time-tracking data remotely, with no app window open:
look up clients, projects and tasks, create and finish tasks, start and stop
timers, and answer "how much time did I spend on X". The AI talks to the
existing sync API over the Model Context Protocol (MCP) and signs in through the
existing Logto accounts.

Success means: a user adds one connector in Claude, signs in once with their
usual account, and can say "start a timer on the invoice task" and see it
running in every app within seconds — counted, split and stopped exactly like a
timer started in an app.

## Scope

In v1, eleven tools:

| Tool                 | What it does                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `list_clients`       | Clients; archived only when asked.                                                                             |
| `list_projects`      | Projects, optionally of one client; archived only when asked.                                                  |
| `list_tasks`         | Tasks, filtered by project, open/done/all (default open) and a title search; at most 200, default 50.          |
| `create_task`        | A task in a project, with optional notes.                                                                      |
| `rename_task`        | A new title.                                                                                                   |
| `set_task_done`      | Done or open again. Done stops that task's running timer first, as the app does.                               |
| `start_timer`        | Start a task. Stops every other running timer unless `keep_others_running`; ends a break; reopens a done task. |
| `stop_timer`         | Stop a task's running timer.                                                                                   |
| `stop_all_timers`    | Stop every running timer on the account.                                                                       |
| `get_running_timers` | What runs now, for how long, and whether the AI or an app started it.                                          |
| `get_time_totals`    | Tracked time between two dates in a time zone, grouped by task, project, client or day.                        |

Not in v1 (follow-ups): editing, adding or deleting time entries; notes, tags,
estimates and sub-tasks as tools; creating clients and projects; breaks as
tools; a read-only permission; zero-configuration sign-in (CIMD); naming the
AI's timers in the app's running marker per client.

## Architecture

```
Claude ──HTTPS──▶ api /mcp ──(auth middleware: Logto JWT, aud = MCP_RESOURCE)──▶ rmcp Streamable HTTP (stateless)
                                                                                    │
                                                         tool handlers (server/src/mcp/tools/)
                                                           │ reads: SQL bound to the token's sub
                                                           │ writes: UploadOps ──▶ apply::apply_op (one transaction)
                                                           ▼
                                                        Postgres ──logical replication──▶ PowerSync ──▶ every app
        banker (background, every 15 s) ──▶ banks the AI's own running entries ──▶ Postgres
```

- **Where.** A new module `server/src/mcp/` in the existing `sync-api` crate,
  mounted into the existing router. No new service, no new deploy.
- **SDK.** The official Rust SDK, `rmcp` 3.5 (`server`, `macros`,
  `transport-streamable-http-server`), with `schemars` 1 for tool input
  schemas. Stateless (`legacy_session_mode: false`), JSON responses. Stateless
  keeps a restart or a second instance during a deploy invisible to clients.
- **Switch.** `MCP_RESOURCE`, e.g. `https://api.knorky.com/mcp`. It is the
  canonical address of the MCP endpoint, the token audience, the `resource` in
  the metadata, and (its host) the only `Host` the endpoint accepts. Its path
  must be exactly `/mcp`, where the service is mounted; the server refuses to
  start otherwise. Unset: no
  `/mcp`, no metadata route, and an informational line at startup —
  self-hosters opt in, and for one who never wants it this is the normal state.
- **Writes** go through the upload write path, `apply::apply_op` — validate,
  lock the row, conflict rules, parent check, write, change log, cascade — one
  transaction per tool call. The AI is a pseudo-device: device id
  `ai-assistant`, client id `ai-assistant:<uuid per call>`, op ids 1…n. Writes
  therefore replicate to every device like any upload, obey every conflict rule,
  and appear in a task's Change history.
- **Reads** are plain SQL, every query bound to the token's `sub` and excluding
  soft-deleted rows.
- **Limits.** `/mcp` keeps the 4 MiB body limit and the 30 s timeout, but not
  the per-IP rate limit: Claude's requests for every user arrive from
  Anthropic's shared addresses, so a per-IP bucket would throttle all users of
  the connector together. Instead the MCP auth middleware limits per user (the
  token's `sub`) once a token is verified, and per IP only for requests whose
  token is missing or invalid. Both answer `429`. The metadata routes stay in
  the per-IP group.
- **Origin.** A request whose `Origin` header is not one of
  `CORS_ALLOWED_ORIGINS` is refused 403 (MCP spec, against DNS rebinding);
  Claude's servers send no `Origin`. rmcp enforces this and the `Host` check.

## Sign-in

The MCP authorization spec makes the MCP server an OAuth 2.1 resource server
and lets it name an outside authorization server. Logto stays the only one.

- **Protected Resource Metadata** (RFC 9728) at
  `/.well-known/oauth-protected-resource/mcp` and at the root
  `/.well-known/oauth-protected-resource`:
  `{"resource": MCP_RESOURCE, "authorization_servers": [OIDC_ISSUER], "bearer_methods_supported": ["header"], "scopes_supported": ["openid"]}`.
  v1 has no permissions, but the one scope `openid` is listed: the live check
  showed the local Logto answers `access_denied` to a request with no scope,
  or with only `offline_access` and no consent prompt, while MCP clients add
  `offline_access` only to a non-empty scope list (SEP-2207). With `openid`
  listed, a client asks for `openid offline_access` and Logto issues a JWT
  for `MCP_RESOURCE`. A refresh token comes only when the request also
  carries `prompt=consent` (OpenID Connect's rule for `offline_access`);
  Logto's "Always issue Refresh Token" applies to traditional web
  applications only, not to the Native one. Without it the client signs the
  user in again when the access token expires (the resource's access token
  expiration time, default one hour).
- **401** for a missing or invalid token, with
  `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp"`.
  Claude only reads the header on a 401. An unreachable Logto is `503` with
  `Retry-After`, as on every other route.
- **Discovery of Logto.** For the issuer `https://auth.knorky.com/oidc`, MCP
  clients try `/.well-known/oauth-authorization-server/oidc`,
  `/.well-known/openid-configuration/oidc`, then
  `/oidc/.well-known/openid-configuration`. Logto answers the third. Nothing to
  build.
- **Audience.** A second `auth::oidc::Verifier`, same issuer, audience
  `MCP_RESOURCE`. A sync token (audience `API_RESOURCE`) is refused at `/mcp`,
  and an MCP token is refused by every sync route, so neither token can be
  passed through to the other. This audience binding is the only scoping in
  v1; there are no Logto permissions, matching the existing API resource.
- **Client registration.** Self-hosted Logto 1.43 has no Dynamic Client
  Registration and no Client ID Metadata Documents. So one Logto application,
  "AI assistants", is pre-registered: a Logto **Native** application (public,
  PKCE, no secret; Native is the type that accepts both an `https` and a
  loopback redirect). Its redirect URIs: `https://claude.ai/api/mcp/auth_callback`
  for claude.ai, Claude Desktop and the Claude apps, and
  `http://localhost:33418/callback` for Claude Code. Claude Code picks a random
  port unless told otherwise, and Logto matches the port for `localhost`
  (it ignores it only for `127.0.0.1`), so the docs tell Claude Code users to
  pass `--callback-port 33418`. The live check probes that Logto accepts both
  redirect URIs; if the Claude Code one cannot be made to match, Claude Code is
  dropped from v1's docs and the report says so. The user pastes its
  client ID into Claude's connector dialog once. When Logto supports CIMD
  (Logto Cloud does since October 2026), that step can go.
- **Logto setup** (done by hand in the admin console): an API resource whose
  identifier is exactly `MCP_RESOURCE`, and the application above. Documented
  in `docs/logto-setup.md`, new section "AI assistants (MCP)".
- **User docs**: a new page, `docs/ai-assistant.md`: what the AI can do, where
  to find the MCP address and client ID (Settings → Account), and step by step
  for claude.ai / Claude Desktop (Settings → Connectors → Add custom connector →
  Advanced settings) and for Claude Code (`claude mcp add --transport http …
--client-id … --callback-port 33418`). Operators: `MCP_RESOURCE` in
  `docs/deploy-railway.md` and `server/README.md`.

## Timers: the server is a device

How timers work today (`docs/sync.md`, "Running timers across devices"): each
running entry has an owner (`owner_device_id`) and the time the owner last
banked it (`heartbeat_at`). Only the owner writes `duration_ms`, every 15 s.
With N timers running on the account each is credited 1/N of wall-clock time:
every owner re-reads the account's running set each beat and banks its own
entries at speed 1/N. Other devices show a foreign entry as
`duration_ms + (now − heartbeat_at) × 1/N`. Any device may stop any entry. An
owner silent for 120 s, or no owner at all, is claimed by the next device that
looks. Idle detection and the "app was closed" prompt touch only entries the
device owns.

A timer the AI starts needs an owner that keeps banking it whether or not any
app is open. So the server becomes one more device:

- **Owner.** Entries the AI starts have `owner_device_id = 'ai-assistant'`.
- **Banker.** A background task in the API, every 15 s: for each user with a
  running `ai-assistant` entry, one transaction that locks the user's running
  set (`FOR UPDATE`), takes N from it, and writes `duration_ms` and
  `heartbeat_at` for the AI's entries only, through `apply_op`. These are
  heartbeat-only patches, which the change log already skips. A partial index
  (`server/migrations/0008_*.sql`) finds those users without scanning
  `time_entries`. Two API instances overlapping during a deploy are harmless:
  the row locks serialize them and each computes from the stored row.
- **Locking the running set** means: a per-user advisory lock
  (`pg_advisory_xact_lock(<namespace>, hashtext(user_id))`), then the user's
  running rows `FOR UPDATE`. The advisory lock is what serialises two calls
  while nothing runs — no row to lock — so parallel `start_timer` calls never
  open two entries. Every MCP transaction that changes timers or tasks, and
  the banker, takes it first (`lock_running` in `server/src/mcp/timers.rs`).
- **Banking rule.** `banked = duration_ms + max(0, now − (heartbeat_at ?? start_time)) × speed(N)`,
  `speed(N) = 1` for N ≤ 1, else `1/N` — exactly what an app computes for an
  entry it shows but does not own (`segmentFor` in `src/stores/timer.ts`).
- **Start.** One transaction: lock the running set; bank the AI's own running
  entries up to now at the old N; unless `keep_others_running`, stop every
  other running entry (each credited by the rule above at the old N); end a
  running break; reopen the task if done; insert the new entry (owner
  `ai-assistant`, `heartbeat_at = start_time = now`, duration 0). If the task is
  already running, nothing new is opened and the answer says so. The answer
  always lists what was stopped (task titles and how long each ran) and whether
  a break was ended.
- **Stop.** Same pattern: lock, bank the AI's own entries at the old N, then
  write what the app's stop writes — `end_time`, `duration_ms`,
  `owner_device_id = NULL`, `heartbeat_at = NULL`, `updated_at`. Device-owned
  entries may be stopped too: any device may stop any timer.
- **Apps online at the same time** see the AI's entry as running elsewhere and
  include it in N at their next re-read (within about a second of the download,
  at most one beat). They never claim it while the server beats. If the API is
  down for more than 120 s, an app claims it — the normal handover — and the
  banker, which only banks `ai-assistant` entries, leaves it alone from then on.
- **The app's switch stops the AI's timers.** Pressing Play in an app (the
  switch: `start`, and `resumeTasks` through it) and Stop all end the
  `ai-assistant` entries along with the device's own, each credited by the
  banking rule above from the server's last beat — never from the app's own
  clock. Timers owned by the user's other devices stay running, as before.
  The AI's timer stands in for the user's own work, which the user has just
  switched away from (owner ruling, final review).
- **A stop beats a late heartbeat.** The existing rule ignores any write of
  `heartbeat_at` or `owner_device_id` on a stopped entry, so a banker beat or a
  device beat that lands after a stop changes nothing.
- **Formats.** Timestamps are written as the app writes them
  (`2026-10-10T12:34:56.789Z`, which the app compares as strings), ids as
  lowercase UUID v4.
- **Known limit, inherited:** a device whose clock runs more than two minutes
  ahead of the server sees the server's heartbeat as stale and claims the
  entry. Already in the backlog as clock skew.
- **Accepted inaccuracy, inherited:** when the AI starts or stops a timer, apps
  owning other running entries switch to the new 1/N at their next re-read, up
  to one beat later — the same bound the app accepts between two devices today.
- **No idle detection** for the AI's timers: the server cannot know whether
  the user is at a keyboard, and an app's idle handling and "app was closed"
  prompt never touch them. They run until stopped, from Claude or from any
  app — pressing Play on another task in an app stops them too.

## In the apps

- **Labels.** Where an entry's owner or a change's device is `ai-assistant`,
  the running marker says "Started by your AI assistant" and the Change history
  says "AI assistant" instead of "another device" (EN + DE). The id lives in one
  TypeScript constant; a server test checks that it matches the Rust one.
- **Play stops the AI's timer.** The app's switch (`stopAll`, which `start`
  calls) stops entries owned by this device and by `ai-assistant`, never those
  of another device; idle handling (`stopAllAt`, `discardIdleAndResumeAll`)
  and `creditAway` stay owner-only. See "Timers: the server is a device".
- **Settings → Account**, signed in: a block "Connect an AI assistant" with
  **MCP address** and **Client ID**, each with a copy button, and one line:
  paste both into Claude's connector dialog, under Advanced settings.
  - The MCP address is read from the server, not guessed: the app fetches the
    public metadata document (`/.well-known/oauth-protected-resource/mcp`) from
    its data server and shows its `resource`. That is exactly `MCP_RESOURCE`,
    which the connection needs character for character. The web app fetches it
    directly (the route is public and covered by CORS); the desktop asks Rust
    through a new command, `sync_mcp_resource`, because Rust owns the desktop's
    network access.
  - The client ID comes from the hosted configuration (`src/config/hosted.ts`),
    overridable by a build variable like the existing three. It is not a secret:
    the application is public and uses PKCE.
  - The block shows only when the document exists and the build knows a client
    ID. So nothing half-working shows before the Logto application exists in
    production, or on a server with MCP switched off.

## Tool behaviour details

- **Answers** are JSON text: ids, names, and for durations both minutes and
  `h:mm`. Times are ISO 8601; with a `timezone` given, in that zone.
- **Descriptions** say plainly what a tool changes; `start_timer`'s says it
  stops the other running timers unless `keep_others_running` is true.
- **Errors** are tool errors (`isError: true`) with a plain sentence the AI can
  pass on — "No task with that id in your account." A row of another user reads
  exactly like a missing row. Invalid arguments are refused before any query.
- **`create_task`** writes what the app's `insertTask` writes: on top of the
  project (`sort_order = min − 1`), the project's or else the client's hourly
  rate snapshotted, billable, not done, no estimate. Refused in a missing,
  deleted or archived project.
- **`list_tasks`** search is a case-insensitive substring match on the title.
  Each task says whether it is running.
- **`get_time_totals`** takes `from_date` and `to_date` (inclusive,
  `YYYY-MM-DD`) and an IANA `timezone` (required). An entry counts on the day it
  started, as in the app's reports. Running entries count their credited time
  so far. Entries of deleted tasks do not count. Range at most 366 days.

## Error handling

- Database failures during a tool call roll the transaction back and answer a
  generic tool error ("Could not save that; please try again"); the detail is
  logged with the request id, never returned.
- An op that `apply_op` rejects or ignores (e.g. a conflict rule) rolls the
  whole tool call back and answers why, in plain words.
- The banker logs and skips a user whose beat fails, and tries again next beat;
  it never stops the server.

## Testing

Rust integration tests (`server/tests/mcp_*.rs`) over real HTTP against the
in-process app and the mock issuer, with a small JSON-RPC test client:

- 401 with `WWW-Authenticate` naming the metadata; the metadata document.
- Cross-audience both ways: a sync token at `/mcp` → 401; an MCP token at
  `/sync/status` → 401.
- `/mcp` and the metadata are absent (404) without `MCP_RESOURCE`.
- Rate limits: per user once authenticated (one user's burst does not limit
  another from the same address), per IP for bad tokens.
- A foreign `Origin` → 403.
- Isolation: another user's clients, projects, tasks and entries are invisible
  and cannot be renamed, finished, started or stopped.
- Each tool's effect on the rows, including that `create_task`'s row matches
  the app's.
- `start_timer`: stops other entries with the 1/N credit, ends a break, reopens
  a done task, refuses a second entry for a running task; `keep_others_running`.
- `stop_timer`, `stop_all_timers` credits; `set_task_done` stops the timer.
- Banker: banks at 1/N with N from the whole running set, logs nothing, leaves
  device-owned entries alone, and a stop beats a late server beat and a late
  device beat.
- `get_time_totals` across a day boundary in `Europe/Berlin`.

Unit tests for the banking rule, the timestamp format and day ranges. Frontend
tests for the Settings block (hidden without a document or a client ID) and
both "AI assistant" labels; a desktop Rust test for `sync_mcp_resource`. Plus a live check
against the local Logto in docker: the real OAuth code flow with PKCE, a token
for `MCP_RESOURCE`, then `initialize`, `tools/list` and `tools/call` against a
locally running API.

Not verifiable before merge, and to be said so in the pull request: a round
trip against the **production** Logto and a real claude.ai connector. That
needs the Logto API resource and application created in production first.

## Decisions made overnight

The owner was asleep and asked for the superpowers workflow with an AI proxy
answering in their place. Every question the workflow would have asked them
went to a separate agent (Claude, model "fable") given the question, the
options with a recommendation, the context and the owner's profile, and told to
answer as the owner would. Its answers are recorded here verbatim in substance,
for the owner to confirm or overturn.

| #   | Stage                   | Question                                                                                                                                           | Answer (proxy)                                                                                                                                                                                                                                                                                                                                                                           |
| --- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Clarifying              | What does the AI's "start timer on X" do with running timers?                                                                                      | Stop every running timer on the account, then start X; `keep_others_running: true` starts it in parallel; the answer names what it stopped. "Start X" means "I'm now working on X", and the user cannot see which device owns what.                                                                                                                                                      |
| 2   | Clarifying              | Day boundaries for totals, when the server has no time zone                                                                                        | Dates (inclusive) plus a required IANA `timezone`; an entry counts on the day it started, as in the app. UTC days are wrong for Berlin; raw timestamps push the maths onto the AI.                                                                                                                                                                                                       |
| 3   | Clarifying              | Where do users learn how to connect?                                                                                                               | A docs page plus a small read-only Settings → Account block (address, copy button, one sentence, EN + DE, signed in only). A wizard is v2 at best.                                                                                                                                                                                                                                       |
| 4   | Approach                | Who owns a timer the AI starts?                                                                                                                    | The server is a device: it owns the entry and banks it every 15 s at 1/N. Correct when no app is open, never picked up by a stray tab's idle detection, existing handover rules cover an outage, no client change needed.                                                                                                                                                                |
| 5   | Approach                | How do AI clients sign in?                                                                                                                         | Logto stays the only authorization server: a new API resource `https://api.<domain>/mcp`, one pre-registered public PKCE application, its client ID shown in Settings and docs. No home-made OAuth server.                                                                                                                                                                               |
| 6   | Approach                | Permissions inside the token                                                                                                                       | Audience-only in v1, every query bound to the token's `sub`; `mcp:read`/`mcp:write` with a default role is a follow-up. Avoids Logto's RBAC trap where a missing role silently yields refused tokens.                                                                                                                                                                                    |
| 7   | Approach (addition)     | Anything the owner would insist on?                                                                                                                | Tests proving cross-audience rejection both ways and that a stop beats a late server heartbeat; plain Settings wording, "MCP address" and "Client ID", one line on where to paste them, EN + DE.                                                                                                                                                                                         |
| 8   | Design: architecture    | Approve?                                                                                                                                           | Approved with a change: rate-limit `/mcp` per user once authenticated and per IP only for bad tokens, because Claude's traffic for all users shares Anthropic's addresses. The "MCP off" startup line is informational, not a warning.                                                                                                                                                   |
| 9   | Design: tools           | Approve?                                                                                                                                           | Approved. `start_timer`'s description must say plainly that it stops other timers by default.                                                                                                                                                                                                                                                                                            |
| 10  | Design: timers          | Approve?                                                                                                                                           | Approved as written, including the "AI assistant" wording and the inherited clock-skew limit.                                                                                                                                                                                                                                                                                            |
| 11  | Design: UI, docs, tests | Approve?                                                                                                                                           | Approved with a change: the Settings block reads the MCP address from the server's metadata document instead of guessing data server + `/mcp`, and shows only when that document exists and a client ID is known. The report must say production Logto was not exercised.                                                                                                                |
| 12  | Spec review             | Approve the written spec?                                                                                                                          | Changes: (1) `start_timer`'s answer lists what it stopped and the ended break; (2) name the user docs page and the Logto docs section; (3) Claude Code's callback port is not fixed by default — make it explicit (`--callback-port`) and verify Logto accepts the redirect, or drop Claude Code from v1; (4) state in Testing that production Logto is not exercised. All four applied. |
| 13  | Spec re-review          | Approve the revised spec?                                                                                                                          | Approved: all four changes are where they belong.                                                                                                                                                                                                                                                                                                                                        |
| 14  | Plan review             | Does the plan capture what you want?                                                                                                               | Changes: (1) the list tests must seed tasks in a deleted and an archived project and prove the deleted one's tasks never show — applied, and an archived project's tasks are listed when that project is asked for; (2) use a different commit trailer — not applied: the trailer is the one the owner's session instructions prescribe; the proxy saw its own model name.               |
| 15  | Execution method        | Subagent-driven or native?                                                                                                                         | Subagent-driven: a reviewer after the timer task catches a wrong 1/N credit before totals and the banker build on it — the mistake that would reach an invoice.                                                                                                                                                                                                                          |
| 16  | Final review            | When the user presses Play on another task in an app, should a timer the AI started keep running (today's "switch is about this machine") or stop? | Stop it: pressing Play means "I'm working on Y now", and a timer the assistant started belongs to no other machine, so leaving it running would silently halve billable hours. Timers on the user's other devices stay as today; idle handling never touches AI timers.                                                                                                                  |
