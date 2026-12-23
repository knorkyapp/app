# Sync architecture

The app stores everything in a local SQLite file, and that stays the default.
Sync is optional: an install that never signs in never talks to a server and
works offline forever. Signing in adds a second copy of the data on a server,
so the same account can be used on several desktops and survive a dead disk.

This document describes how sync works today. For running the backend, see
[self-hosting.md](self-hosting.md), [logto-setup.md](logto-setup.md) and
[deploy-railway.md](deploy-railway.md). For building the app, see
[building.md](building.md).

## Scope

- **One person, many devices.** No shared workspaces, no team members.
- **A running timer is visible everywhere.** A task running on one machine
  shows as running, and counting up, on the others.
- **Offline is normal.** A laptop offline for weeks syncs without losing work.
- **Old apps keep working.** A build older than the server keeps syncing and
  does not destroy data it does not understand.

## The pieces

| Piece       | Where                                  | Job                                                                                           |
| ----------- | -------------------------------------- | --------------------------------------------------------------------------------------------- |
| Desktop app | `src-tauri/src/sync/`                  | Owns the SQLite file, queues local writes, uploads them, applies downloads.                   |
| Sync API    | `server/` (Rust, Axum, sqlx)           | Verifies sign-ins, mints PowerSync tokens, applies uploads to Postgres, keeps the change log. |
| PowerSync   | `journeyapps/powersync-service:1.26.1` | Replicates Postgres to devices over `/sync/stream`.                                           |
| Postgres    | Postgres 17, `wal_level = logical`     | The server copy.                                                                              |
| Logto       | `svhd/logto:1.43.0`                    | Accounts. Any OpenID Connect provider that supports the `resource` parameter can replace it.  |

Rust owns everything that talks to the network. The frontend never sees a
token; it calls Tauri commands (`sync_prepare`, `sync_enable`, `sync_disable`,
`sync_reset`, `sync_status`, `sync_rejections`, `sync_history`, …) and listens
for two events: a status event and a "changes arrived, reload" event.

## How data moves

**Writing.**

1. The app writes to its own SQLite tables, online or not.
2. A generated trigger records the change in PowerSync's upload queue
   (`ps_crud`). An update records only the columns that changed.
3. When connected, the connector (`sync/connector.rs`) takes one local
   transaction off the queue and posts it to `POST /sync/upload`.
4. The API applies each operation to Postgres under the
   [conflict rules](#conflict-rules) and answers with one result per
   operation.
5. The connector completes the transaction, and the queue moves on.

**Reading.** PowerSync replicates the `powersync` publication out of Postgres
and sends each device the rows of its own user. The SDK applies them to the
local tables through the statements in `sync/schema.rs`. The controller then
emits the "applied" event, and the frontend reloads its stores.

PowerSync never writes to Postgres. All writes go through the API, so the
write path stays in code this project controls.

### Why Sync Streams

The rules file (`docker/powersync/sync-config.yaml`) uses Sync Streams, not the
legacy `bucket_definitions`. One stream, `user_data`, with
`auto_subscribe: true` and one `SELECT * … WHERE user_id = auth.user_id()` per
table. The Rust client syncs an auto-subscribed stream with no subscription
code, and the SDK reports `has_synced` and `last_synced_at` only for streams.
The status indicator depends on both.

`SELECT *` is deliberate: columns this build does not know still arrive (see
[Version skew](#version-skew)).

PowerSync does not check the rules against the database. A misspelled table
syncs nothing, silently. `server/tests/schema_consistency.rs` asserts that the
rules, the publication and the API's `SYNCED_TABLES` name the same nineteen
tables.

## The local database

The nineteen synced tables are PowerSync **raw tables**: ordinary SQLite tables
owned by the app. `src/storage/schema.sql` stays the canonical DDL, every query
in `src/storage/sql/` runs on them unchanged, and foreign keys stay enforced. Every `REFERENCES`
clause is `DEFERRABLE INITIALLY DEFERRED`, because downloaded rows arrive in an
order the app does not control.

The synced tables, parents first: `workspaces`, `clients`, `client_goals`,
`projects`, `tasks`, `time_entries`, `task_links`, `tags`, `task_tags`,
`task_fields`, `task_field_values`, `saved_views`, `invoice_exports`, `breaks`, `working_days`, `agent_work`, `account_settings`,
`dashboard_widgets`, `notes`. Settings in
`settings.json` do not sync (those in `account_settings` do),
and neither does the device id.

- **The connection.** `db::open()` opens a PowerSync connection pool: one
  writer and five read-only readers. The app's queries are written once, in
  TypeScript (`src/storage/sql/`), and reach the pool through the SQL bridge
  (`src-tauri/src/sql_bridge.rs`): a read runs on a reader, and every write
  runs in a transaction that holds the writer until it commits. A write on a
  reader fails loudly.
- **Triggers exist only while sync is on.** `sync/triggers.rs` generates three
  per table (`sync_crud_<table>_insert|update|delete`) with
  `powersync_create_raw_table_crud_trigger`. Signing in installs them; signing
  out removes them. Without them a write queues nothing, so a signed-out
  device builds no queue. `installed()` is how the app tells whether sync is
  on.
- **`ignore_empty_updates`** is set on every table, so a no-op `UPDATE` queues
  nothing.
- **`_extra`** is a local-only column on every synced table. It holds, as JSON,
  every server column this build does not declare. It is never uploaded.
- **Applying a server row** uses `INSERT … ON CONFLICT(id) DO UPDATE`, never
  `INSERT OR REPLACE`. REPLACE deletes first, and that delete would fire
  `ON DELETE CASCADE`. A column the server row lacks falls back to the
  `schema.sql` default.
- **`sync_rejections`** is a local table with no triggers. See
  [Rejected changes](#rejected-changes).

## Running it locally

`docker-compose.yml` runs the whole backend:

```sh
cp .env.example .env                   # set POSTGRES_PASSWORD
docker compose build api
docker compose run --rm api gen-key    # put the output in .env as SYNC_SIGNING_KEY
docker compose up -d
```

| Service     | Host address                             | Notes                                                                                                                                                            |
| ----------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres`  | `127.0.0.1:5432`                         | `wal_level = logical`. `docker/postgres-init/` creates three databases on first start: Logto's, the application's, and PowerSync's bucket storage. Named volume. |
| `logto`     | `localhost:3001`, admin `localhost:3002` | Its own database: Logto takes over the `public` schema. Seeded idempotently on start.                                                                            |
| `api`       | `localhost:8080`                         | Runs its migrations before it listens, so a healthy `api` means the `powersync` publication exists.                                                              |
| `powersync` | `localhost:8090`                         | Waits for `api` to be healthy. Listens on 8080 inside the container; 8080 on the host is the API.                                                                |

Everything binds to loopback. Images are pinned to exact tags.

`SYNC_SIGNING_KEY` is checked by the API binary, not by compose, so
`docker compose up -d postgres logto` works without it. Without it the `api`
container restart-loops, and `powersync` never starts.

Configure Logto by hand the first time: [logto-setup.md](logto-setup.md).

**Replication slots.** A stopped PowerSync service leaves its replication slot
behind, and an idle slot makes Postgres keep WAL forever. If you stop it for
good, drop the slot:

```sql
SELECT pg_drop_replication_slot(slot_name)
  FROM pg_replication_slots WHERE slot_name LIKE 'powersync%';
```

**Tests.**

- Server: `cargo test --manifest-path server/Cargo.toml` with `DATABASE_URL`
  pointing at the compose Postgres (see `server/README.md`). Most tests write
  uniquely named rows into the shared database; `schema_consistency.rs` gets a
  throwaway one.
- Desktop: `cargo test --manifest-path src-tauri/Cargo.toml`. The connector
  and controller tests run against real PowerSync databases in temp files and
  a mock API.
- End to end: `scripts/e2e-sync.ps1` runs `src-tauri/tests/sync_two_devices.rs`
  against the real PowerSync service, with the API in-process on port 18080.
  It applies `docker/e2e/compose.e2e.yml` for the run and removes it after.
  Never leave that override up: with it, PowerSync refuses the compose API's
  tokens.
- Desktop and web together: `node scripts/sync-pair/run.mjs` signs a test
  copy of the desktop app and the web app in to the compose stack as one test
  user and measures how long a timer change takes to reach the other side.
  See [testing-sync.md](testing-sync.md), which also covers signing your own
  dev apps in to test accounts by hand.

## Accounts and tokens

Two kinds of token are involved.

**The sign-in (Logto access token).** The desktop signs in with Authorization
Code and PKCE in the system browser, redirecting to `http://127.0.0.1:<port>`
on a port the OS picks. It requests `openid profile email offline_access` and
a `resource`.

- `offline_access` matters. Without it the refresh token dies with the Logto
  session, whatever its own lifetime says.
- The `resource` (RFC 8707) is derived from the API address; the two always
  hold the same string. Without it Logto issues an opaque token the API cannot
  verify.
- The refresh token lives in the OS keychain. Logto rotates it on every
  refresh, so the new token is saved before it is used.
- Access tokens are cached in memory and refreshed 60 s before they expire.
- Sign-out revokes the refresh token at the provider's revocation endpoint
  (best effort) and drops the local tokens. It does not use the end-session
  endpoint: the post-logout redirect has no loopback port exception.

The API verifies the access token itself (`server/src/auth/oidc.rs`):

- `iss` must equal `OIDC_ISSUER` exactly, and `aud` must equal `API_RESOURCE`.
- Keys come from the issuer's discovery document and are cached by `kid`. An
  unknown `kid` triggers at most one refetch per 10 s.
- The algorithm comes from the matched key, allow-listed to ES256, ES384 and
  RS256. Never from the token header, and never hardcoded: a self-hosted Logto
  signs with ES384.
- `OIDC_FETCH_BASE` replaces the issuer's origin for fetching only. Inside
  compose the API reaches Logto as `http://logto:3001` while tokens say
  `http://localhost:3001/oidc`.
- If the issuer cannot be reached, the API answers `503` with `Retry-After`,
  not `401`. An outage is not a rejected sign-in.

The verified `sub` becomes `user_id` on every row the API writes. The client
never sends `user_id`.

**The PowerSync token.** `GET /sync/token` mints one for the caller:

- ES256, five-minute lifetime, `sub` = the Logto `sub`, `aud` =
  `POWERSYNC_AUDIENCE` (default `powersync`).
- `kid` = the first 16 hex characters of SHA-256 over the public key's
  uncompressed SEC1 point, so the same key always has the same `kid`.
- The answer also carries the PowerSync endpoint (`POWERSYNC_PUBLIC_URL`).
- PowerSync verifies it against `GET /.well-known/jwks.json`.

Minting here rather than pointing PowerSync at Logto keeps the mapping from
person to data in this project's code.

Every API call from the desktop sends the cached access token. A `401` earns
one forced refresh and one retry.

## Upload protocol

The current version is 18. The server holds it in
`server/src/routes/upload.rs` (`PROTOCOL_VERSION`), the client in
`src-tauri/src/sync/http.rs` (`PROTOCOL`). The server also takes every
older version down to `MIN_PROTOCOL` (now 13, see the protocol-13 note
under [Conflict rules](#conflict-rules)); see
[Version skew](#version-skew).

**Request.** `POST /sync/upload`

| Header            | Value                                                                |
| ----------------- | -------------------------------------------------------------------- |
| `Authorization`   | `Bearer <Logto access token>`                                        |
| `X-Sync-Protocol` | `15`                                                                 |
| `X-Sync-Device`   | The app's device id, the same value it writes into `owner_device_id` |
| `X-Sync-Client`   | PowerSync's client id for this database (`powersync_client_id()`)    |

```json
{
  "ops": [
    {
      "opId": 42,
      "op": "PATCH",
      "table": "tasks",
      "id": "…",
      "data": { "title": "…", "updated_at": "…" },
      "metadata": null
    }
  ]
}
```

- `opId` is the `ps_crud` id. The API dedupes on it.
- `op` is `PUT`, `PATCH` or `DELETE`. A `PATCH` names only the columns that
  changed. `data` is `null` for a delete.
- `metadata` is `null`, `"backfill"` (first sign-in, see
  [First sign-in](#first-sign-in)) or `"restore"` (an explicit undelete; the
  app does not send one yet).

**Response.** `200` with one result per op, in op order:

```json
{
  "results": [
    { "status": "applied" },
    { "status": "ignored", "reason": "deleted rows stay deleted" },
    { "status": "rejected", "code": 409, "reason": "its parent is missing" }
  ]
}
```

| Whole-request status | Meaning                                                          | Client does                                                                                   |
| -------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `400`                | Missing header, or a body that is not `{"ops": [...]}`           | Keeps the ops queued and reports an upload error. This is a client bug, not the user's fault. |
| `401`                | Bad token                                                        | One forced refresh, one retry; then "sign in again".                                          |
| `413`                | More than 500 ops, or a body over 4 MiB                          | Splits the chunk in half and retries.                                                         |
| `426`                | A protocol outside `minProtocol` to `protocol`, both in the body | Pauses sync (see [Version skew](#version-skew)).                                              |
| `429`, `5xx`         | Rate limit, or a database failure that is not the op's fault     | Retries the whole transaction later.                                                          |

Per-op results:

| Result         | When                                                                                                                                                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rejected 400` | Unknown table or column, a value of the wrong type, `data` naming `id`, a NUL character, or any other database refusal of the op itself.                                                             |
| `rejected 402` | The account's [capabilities](capabilities.md) do not allow it (`needs a paid plan`): a new or restored row past a limit, or a change under a read-only workspace, client or project.                 |
| `rejected 403` | The row id belongs to another user.                                                                                                                                                                  |
| `rejected 409` | A unique index refused it, or a foreign key points at a row this user does not have (`its parent is missing`).                                                                                       |
| `ignored`      | Nothing to write: `no such row`, `deleted rows stay deleted`, `entry already stopped`, `server copy is newer`, `kept as a separate copy`, `already present`, or `already recorded` for a re-sent op. |

**How the API applies a batch.** One transaction per request, one savepoint per
op. A rejected op rolls back alone and the rest apply. Table and column names
are checked against the schema read from `information_schema` at startup;
values are always bound parameters. Validation is strict: booleans are `0`/`1`,
timestamps are strings, and a JSON `true` is refused rather than coerced.

The API never writes a whole row. A `PUT` is
`INSERT … ON CONFLICT (id) DO UPDATE SET <sent columns>`, guarded by `user_id`.
A `PATCH` is `UPDATE … SET <sent columns>`. Both also set `server_updated_at`.
A stale client therefore cannot blank a column it did not send.

Database errors are sorted by SQLSTATE. Connection, transaction, deadlock,
lock, resource and internal errors fail the whole request with `500`, so the
client retries. Anything else is the op's own fault and rejects it.

**Re-sending is safe.** Before applying, the API looks up this client's op ids
in the change log. An op already applied or ignored, with the same operation
and data, is answered from the log and not written again. A note's log row may
lack its text columns, because the text went into a second note (rule 10 below);
it still counts as the same op. A previously rejected op is evaluated again.

**The client side.** The connector sends one local transaction in chunks of at
most 500 ops and 1 MiB, and splits further on `413`. A single op still too
large is refused on its own. It completes the transaction only after every
chunk has per-op answers. If any chunk fails, nothing is completed and the SDK
sends the whole transaction again later. An answer with the wrong number of
results counts as a retryable failure.

The API also limits each client IP to 30 requests/s with a burst of 120
(`/health` is exempt). Behind a proxy, set `TRUST_PROXY_HEADER=1` so the limit
keys on the forwarded address. Uploads time out after 120 s, other routes after
30 s.

## Conflict rules

The API applies each op in this order: validate, lock the caller's current row
`FOR UPDATE`, apply the rules below, check parents, write, log, cascade.

1. **Different columns merge.** One device edits a task's title, another its
   notes; both survive. This holds because the app writes patches, not whole
   rows.
2. **Same column: the later arrival wins.** Order is by arrival at the server,
   not by device clocks. A laptop that was offline for weeks will overwrite a
   newer edit made elsewhere. The change log keeps the overwritten value.
3. **Deleting wins.** A `PUT` or `PATCH` cannot clear a stored `deleted_at`.
   That key is dropped and the rest of the op applies. An op left with only
   `updated_at` is ignored. Only a `"restore"` op may undelete.
4. **A stop beats a late heartbeat.** A `time_entries` op that sets
   `heartbeat_at` or `owner_device_id` on an entry that has already stopped is
   ignored. A duration correction on a finished entry still applies.
5. **A back-fill never overwrites newer data.** A `"backfill"` `PUT` on a row
   the server already has applies only if its `updated_at` is strictly newer
   (`linked_at` for `task_links`). A `task_tags` row that exists is left alone.
6. **A row landing under a deleted ancestor is written deleted**, with the
   ancestor's `deleted_at`. This covers a `PUT`, and a `PATCH` that moves the
   row by changing a parent key. The ancestor chain is task → project →
   client → workspace. A task written deleted this way takes its live time
   entries with it.
7. **A missing parent is refused.** Postgres has no foreign keys, so the API
   checks each foreign key the local schema declares. A row pointing at a
   parent this user does not have is rejected `409`. Without this, every device
   that downloaded the orphan would fail its own deferred foreign-key check.
   A `DELETE` that would leave such an orphan, after what goes with the row is
   gone, is rejected `409` too, whatever the table.
8. **Deleting a parent cascades.** When `deleted_at` goes from null to set on a
   workspace, client or project, the API soft-deletes that user's live
   descendants, as the app's own delete does. This catches children created by
   a device that was offline at the time.
9. **A task deleted for good takes what names it.** Tasks are the one row the
   app deletes outright ("delete for good" in the task details). When a `DELETE`
   of a task applies, the API deletes that user's time entries, tag assignments
   and issue links of the task, also those another device sent before the
   delete arrived, and moves its subtasks to the task's own parent. What coding agents worked
   on it (`agent_work`) stays as history, on the task's project instead of the
   task: a row naming a task that is gone would fail every device's
   foreign-key check. Each is a `cascade` log row. A task with a running time entry is refused `409`, so a
   timer running on another device does not lose its time.
10. **A note's text is never overwritten unseen.** This is the exception to
    rule 2, and it runs before rules 3 to 6. `body_rev` names a version of a
    note's text and `body_base` the one it was written on top of. If
    `body_base` is not the stored `body_rev`, the note keeps the stored text
    and the sent one becomes a second note with `conflict_of` set
    (`<note id>:conflict:<body_rev>`); the op's other columns still reach the
    note. If the op moves the note somewhere that is missing or deleted, the
    second note stays where the note was, so it is always visible when made. The
    device's next saves continue that copy, and a text the server already held
    makes none. A deleted note gets no new copy: deleting wins. But a text
    written on top of a version that one of its live copies has or had is
    treated as an edit of that copy. If a back-fill's text was written on top
    of the stored one but rule 5 would ignore it as older, its text alone is
    written. Uploads with notes run one at a time per account.

Postgres has no foreign keys on purpose: a stale device can legitimately send
a child whose parent was deleted elsewhere, and an enforced constraint would
fail that batch forever. The per-user unique indexes on `task_links` (one link
per task and tracker) and `task_tags` do exist, mirroring the local ones. If Postgres
accepted a pair the local index refuses, the next checkpoint would fail on every
device.

A task holds any number of issue links (server migration 0010, desktop
migration 5).

`working_days` (server migration 0011, desktop migration 6, protocol 4) holds
the month plan's changed days: one row per day, saying whether it is a working
day. Its ids are random, as everywhere, so two devices that change the same day
while offline write two rows. There is no unique key to refuse the second one.
The app reads the row written last (`updated_at`, then `id`), and its next
change to that day writes every row of the day (`src/storage/sql/workingDays.ts`).
Since server migration 0014, desktop migration 7 and protocol 5, a row also
holds the day's own time (`minutes`, NULL for none): the month plan asks that
day for exactly that and spreads the rest of the goal over the other days.

Since server migration 0015, desktop migration 8 and protocol 6, a client also
holds its sevDesk contact and its easybill customer (`sevdesk_contact_id`,
`easybill_customer_id`, NULL for none), beside its Lexware Office contact.
On the desktop the two columns follow `_extra`: `clients` is pointed at by
other tables, so the migration adds them instead of rebuilding the table.

Since server migration 0016, desktop migration 9 and protocol 7, a workspace
has task fields (`task_fields`: label, type, `config` as JSON, order) and a
task has a value per field (`task_field_values`: `value` as JSON). A value's
id is `task_id:field_id`, so two devices writing the same field of the same
task update one row. Clearing a value deletes its row rather than setting
`deleted_at`: "deleting wins" would keep a soft-deleted value deleted after
it was set again. A removed field is soft-deleted; its values stay and are
not shown.

Since server migration 0019, desktop migration 12 and protocol 9, a workspace
holds `in_daily_total` (0 or 1, default 1): at 0 the title bar's day total leaves
its work out, and nothing else reads it. On the desktop the column follows
`_extra`, for the reason given for the invoice contacts above.

Since server migration 0022, desktop migration 13 and protocol 10, a task holds
`task_type` and a project `default_task_type` (`timed` or `todo`, default
`timed`). A `todo` task does not track time; a new task starts as its project's
default, and the type is fixed after that. A value an app does not know counts
as not tracking time. On the desktop the columns follow `_extra`, for the
reason given for the invoice contacts above. A build before protocol 10 never
sends `task_type`, so it creates timed tasks even in a project whose default is
to-do; the server stores them as timed, which is harmless.

Since server migration 0023, desktop migration 14 and protocol 11, an issue may
be linked to several tasks: the unique index on an issue's links (`source`,
`external_id`) is gone, on the server and locally, and the app warns instead of
refusing. `create_task` creates such a task and answers with a `warning` naming
the other live tasks that hold the issue. A build before protocol 11 still has
the local unique index and would fail every download that brings a second link
for one issue, so `MIN_PROTOCOL` became 11: those builds get `426` and pause
sync with "update the app" until they are updated.

Since server migration 0024, desktop migration 15 and protocol 13, a task field
can belong to a client or a project: `task_fields` holds `client_id` and
`project_id`, both empty for a workspace's field, at most one set. A task shows
its workspace's fields, then its client's, then its project's; each of those
places numbers its own fields. `workspace_id` stays set on every field. The
server refuses a field whose client or project this user does not have
(`409`, like any missing parent). A field is not deleted with its client or
project, as a workspace's field is not with its workspace. A task moved away
keeps its values of the old place's fields; they are shown, and searched, only
while the task sits there. A build before protocol 13 would show a project's
field on every task of the workspace, so `MIN_PROTOCOL` became 13. On the
desktop the columns follow `_extra`, for the reason given for the invoice
contacts above.

Since server migration 0027, desktop migration 16 and protocol 14, a task holds
`due_date`: the day it is due as `YYYY-MM-DD`, in the user's own calendar with
no time of day or zone, or none. The apps, the API and MCP accept only real
dates; sync stores the text as it comes, as it does a color. On the desktop the
column follows `_extra`, for the reason given for the invoice contacts above.
A build before protocol 14 neither shows nor clears a due date.

Since server migration 0030, desktop migration 18 and protocol 16, a task holds
`starred` (0 or 1: marked important) and `my_day`: the day it was picked for
My Day as `YYYY-MM-DD`, or none. A task is on My Day while `my_day` is today
in the user's own calendar; an earlier day makes it a suggestion for today,
so nothing has to clear the column at midnight. On the desktop both columns
follow `_extra`, as `due_date` does. A build before protocol 16 neither shows
nor clears them.

Since server migration 0031, desktop migration 19 and protocol 17, a task holds
`number`: its short number in its project (#1, #2, ...). Only the server sets
it, through the Postgres trigger `tasks_assign_number`, so every write path
gets one; the next number per project is kept in `task_number_counters`, a
server-only table that is not synced. A number is never given out twice in a
project, and moving a task to another project gives it the next number there.
Clients never set it: a task created on a device has none until the server's
syncs back. Migration 0031 numbered the tasks that existed before it, deleted
ones too, in creation order. On the desktop the column follows `_extra`, as
`my_day` does. The project's counter row stays locked until the upload's
transaction ends, so concurrent creates in the same project wait for each
other (a deadlock between them is retried as transient). Numbers belong to the
account: sign-out clears them on the device, _Upload_ clears them before its
back-fill (the server numbers the uploaded tasks anew), and restoring a
complete backup leaves them out. Each clear runs while no triggers are
installed, so nothing is queued for it.

Since server migration 0017, desktop migration 10 and protocol 8, `agent_work`
records what coding agents (Claude Code, Codex, ...) did: one row per agent
session, day and task, with working time (`work_ms`), `turns` and token counts.
The server writes the rows, from the agents' reports (`record_agent_work`); the
apps never create or change them. (A task deleted for good on a device deletes
its rows there, and that delete syncs.) A row's id is
`aw:{agent}:{day}:{task_id or "-"}:{session_id}`, so a report sent twice
updates one row. It is never the person's working time: no total, goal,
earning, invoice or export reads it. Its `task_id` and `project_id` are
checked like any foreign key, but deleting a task on the server does not delete its agent
work: the history stays.

Since server migration 0035, desktop migration 23 and protocol 20, a row of
`agent_work` also holds `working_until`: until when the agent counts as working
on the task right now, or none. A report with `working: true`, sent during a
turn, sets it to ten minutes ahead by the server's clock; the next one without
it clears it, unless it is older than what the row holds. The apps show a
pulsing diamond on the task until that time. Such a report can create a row with
no time and no turns yet; the apps leave it out of every list of agent work. On
the desktop the column follows `_extra`. A build before protocol 20 parks it
there and shows nothing, so `MIN_PROTOCOL` stays 13.

Since server migration 0032, desktop migration 20 and protocol 18 (which no
release has shipped), `notes` holds the notes of a client or a project: its
`title`, its `body`, `type` (`normal` or `encrypted`, fixed when the note is
created), the day it is about (`note_date`), and the place it hangs under
(`workspace_id`, plus at most one of `client_id` and `project_id`). `body_rev`
names a version of the text and `body_base` the version it was written on top
of; both belong to rule 10 under [Conflict rules](#conflict-rules). A normal
note's `body` is Markdown. An encrypted note's `body` is a JSON envelope the
device made with the note's own password (Argon2id for the key, AES-256-GCM
for the text); only the title stays readable. The server never has a password
and cannot open an envelope. The table follows the usual rules: no foreign
keys, parents checked by the upload (a note's client or project), deleting is
soft, and deleting a client or project cascades to its notes. A build before
protocol 18 does not know the table: it downloads its rows into `ps_untyped`
(see [Schema migrations](#schema-migrations)), so `MIN_PROTOCOL` stays 13.
The app reads and writes it through `src/storage/sql/notes.ts`.

What the server refuses for a note (`server/src/apply/notes.rs` and
`note_envelope.rs`), checked before the conflict rules, so an op they would
ignore is checked too:

- A new note, or an op that names a `type`, with a type other than `normal` or
  `encrypted`: `400`. Without a type nobody could tell whether the text had to
  be encrypted.
- An op that would change a stored note's type: `409`. An encrypted note
  cannot be made readable by sending it again as a normal one.
- A body for an encrypted note that is not an envelope: `400`. This is the
  last line of defence against a device that sends the text readable. An
  envelope has exactly one written form (no extra spaces, another key order,
  or unknown fields), the app's own bounds for the key settings, and the exact
  lengths of salt and nonce; the server and the app run the same list of
  cases (`server/tests/fixtures/note_envelope_cases.json`).
- A body without its `body_rev`, and a `body_rev` or `body_base` without a
  body: `400`. A revision sent alone would give the stored text another name,
  and a later save on top of that name would overwrite the text unseen.

**What the change log keeps of a note.** An applied op is logged as applied:
its checked text is the readable Markdown of a normal note or the envelope of
an encrypted one, so the log never holds an encrypted note's text readable.
Where nobody checked the text, the log keeps only a short list of columns that
hold none: where the note hangs, its type, the two revisions, its day and its
timestamps. The title and the body are left out, and so is a column the server
does not know, because it could hold text under another name. That applies to
an op the server refused (so a refused readable text is not kept), to an op
ignored as `no such row` (without the stored note nobody can tell whether the
text had to be encrypted) and to a delete (its data is never checked). On the
device, `sync_rejections` keeps a rejected note's local row as it is stored,
so an encrypted note's body there is the envelope too.

**An op ignored as `no such row`** (a patch that reached the server before the
note's own create did) is logged `ignored`, with only the columns that hold no
text (see above). Sending it again after the note exists is answered by the
log only when the op has no text: a re-sent patch of the day or the place is
`ignored` with `already recorded`. A re-sent op with a title or a body is
different: the log's columns never equal what was sent, so the server does not
recognise it as the same op, evaluates it again and applies it. Its log row
stays `ignored` (a later row only replaces a `rejected` one). So a still later,
old re-send of that text can be taken for a new op and make an extra copy of
the note; no text is lost. A delete skips the note's refusals (type, envelope,
revision), because its data is never checked; what the log keeps of it is the
same list of columns.

Since server migration 0033 and desktop migration 21 (protocol 18, which no release has shipped), a task holds `note_id`: the id of the note a to-do was made from
("To-do from this line"). It is the account's own link: no foreign key and no parent
check, so the task outlives its note; the app shows nothing when the note is gone.
It is never part of a guest or project share link's answer, of the MCP tools'
task output or of an export. On the desktop the column follows `_extra`, as
`number` does.

Since server migration 0034, desktop migration 22 and protocol 19, a note holds
`pinned` (0 or 1: first in every list of notes) and `color`: the name of its
card's colour (`red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple`,
`pink`, `brown` or `gray`), or none. Neither holds any of the note's text, so
both stay readable on an encrypted note. The server refuses a pin other than 0
or 1 and a colour outside that list (`400`), so neither can carry text, and
keeps both in the change log. On the desktop both columns follow `_extra`, as
a task's do. A build before protocol 19 parks them in `_extra` and neither
shows nor clears them, so `MIN_PROTOCOL` stays 13.

Also since server migration 0018 and desktop migration 11 (still protocol 8,
which no release had shipped yet), `account_settings` holds the settings that
belong to the account rather than to one device: one row per `name`, its
`value` as JSON. The server reads them too: `breaks_enabled` must be `true`
for the AI assistant or the API to start a break. Like `working_days`, two
devices offline can each write a row for one name; the app and the server read
the one written last (`updated_at`, then `id`), and the app's next change
writes every row of that name (`src/storage/sql/accountSettings.ts`). Breaks
were switched on per device before: a device whose account has no
`breaks_enabled` yet brings its old switch along, once its first sync is done.

Since server migration 0029, desktop migration 17 and protocol 15,
`dashboard_widgets` holds the dashboard's widgets, which the AI chat in the
desktop app builds: one row per widget, with its `title`, its json-render
`spec` as JSON, the widget catalog version the spec was written for
(`catalog_version`), and its place in the grid (`layout`, JSON
`{x, y, w, h}`). It belongs to the account (one dashboard per account for
now) and references nothing, so no parent is checked and nothing cascades into
it. Deleting a widget is soft, like every other delete. The server does not
look at the spec; the app validates it before it shows a widget. A build
before protocol 15 does not know the table: it downloads its rows into
`ps_untyped`, from where the build that knows it takes them over (see
[Schema migrations](#schema-migrations)), so `MIN_PROTOCOL` stays 13. The
app reads and writes it through `src/storage/sql/dashboardWidgets.ts`.

### The change log

Every op is recorded in `sync_change_log`: who, which device and client, table,
row, operation, status (`applied`, `ignored`, `rejected` or `cascade`), the
columns as sent (`changed`), and the same columns as they were before
(`previous`; the whole row for a delete). `previous` is what makes
"later arrival wins" recoverable.

One exception: a heartbeat-only patch on a running entry (only
`duration_ms`, `heartbeat_at`, `owner_device_id`, `updated_at`) is applied
but not logged. One running timer would otherwise write about 5,800 rows a
day.

`GET /sync/history?table=<t>&rowId=<id>` returns a row's log, newest first, at
most 200 entries, only the caller's. The task details panel shows it as
_Change history_.

The change log is not in the `powersync` publication, so it never replicates
to devices.

## Running timers across devices

The running timers are one set for the whole account, not one per device: a
timer started on the desktop runs on the phone too, and every device's Play,
Pause and Stop act on that one set. Starting a task (a switch) and pausing
stop every running entry, whichever device started it (`stopAll` in
`src/stores/timer.ts`), so two devices never run different timers. Every
device remembers the set it last saw running as what Play resumes, so a Play
anywhere brings back a group paused anywhere.

Each running entry has an owner: `owner_device_id` is the device that started
it, and `heartbeat_at` is when the owner last banked it.

- Only the owner writes `duration_ms` and `heartbeat_at`, every 15 s.
- Every device shows the entry running, computed from `duration_ms` plus the
  time since `heartbeat_at`.
- Every device re-reads the running set as soon as a download lands
  (`timer.discover()` after the "applied" event), so a start or stop on
  another device shows within about a second. The heartbeat's own re-read and
  this one are queued, never interleaved.
- Any device may stop it. That is one write, not a repeating race.
- After 120 s without a heartbeat (eight missed beats), another device may
  claim it. If two claim at once, the later write wins and the loser stops
  banking at its next beat.
- Idle and gap handling act only on entries this device owns: being away from
  one machine says nothing about work on another.

### One clock for every device

Start, stop and heartbeat times, and the 120-second silence test, compare
times written by different devices. A device whose clock is wrong would bank
the wrong durations and look silent (or not) to the others. So the app does
not read the device's clock directly: it reads `clockNow()`
(`src/utils/clock.ts`), the device's clock plus an offset measured against the
data server.

- `GET /health` answers `serverTime`, the server's clock in Unix
  milliseconds. It needs no sign-in and is outside the rate limit.
- `useServerClock` measures only while signed in: a signed-out or local-only
  install never calls the server for it and uses the device's own clock. It
  measures on sign-in, every 30 minutes, and when the window becomes visible
  again. One measurement takes
  three readings and keeps the one with the shortest round trip
  (`src/sync/serverClock.ts`). The desktop reads through Rust
  (`server_clock_sample`), so CORS does not apply.
- A measurement within 2 seconds of the offset in use is network noise and
  changes nothing, so a correct clock stays exactly the device's own. A
  failed measurement keeps the previous offset. The last offset is
  remembered across launches.
- When the offset changes while this device's timers run, their segments
  move by the same amount, so the correction is never banked as worked time.
- `/health` stamps `serverTime` at the midpoint of its database check.
- The desktop's idle detector stamps idle start in Rust with the device's
  clock; `useIdleWatcher` adds the offset before the timers use it.

### Timers started by an AI assistant

The data server's MCP endpoint ([ai-assistant.md](ai-assistant.md)) lets an
AI assistant start timers while no app is open. For those timers the server
is one more device, with the device id `ai-assistant`
(`ASSISTANT_DEVICE_ID`, in `src/sync/assistant.ts` and in
`server/src/mcp/mod.rs`; a server test checks the two agree).

- **Owner.** An entry the assistant starts has
  `owner_device_id = 'ai-assistant'`, `heartbeat_at = start_time`.
- **Banker.** Every 15 s the api banks the `ai-assistant` entries of every
  user who has one, in one transaction per user that locks the user's running
  set, and writes `duration_ms` and `heartbeat_at` through the upload write
  path. Heartbeat-only patches, so the change log skips them. It never
  touches an entry a device owns.
- **Speed.** With N entries running on the account, each is credited 1/N of
  wall-clock time: `duration_ms + (now − heartbeat_at) × 1/N`, exactly what
  an app computes for an entry it shows but does not own. N counts every
  running entry, whoever owns it.
- **Start and stop** lock the running set (a per-user advisory lock, then
  the running rows, so parallel calls are serialised even while nothing
  runs) and bank the assistant's own entries at the old N first, so a
  change of N never credits time at the wrong speed. Starting stops every other running entry (each credited by the
  same rule) unless the assistant asks to run in parallel, and ends a running
  break. Stopping writes what an app's stop writes. Any entry may be stopped,
  whoever owns it.
- **Apps** show the entry as running elsewhere, "Started by your AI
  assistant", and count it in N from their next re-read. They never claim it
  while the server beats. Pressing Play in an app (and Stop all) stops it
  along with every other running timer, credited by the rule above from the
  server's last beat (`stopAll` in `src/stores/timer.ts`). Idle detection and the "app was
  closed" prompt never touch it: it runs until someone stops it.
- **Ends with its session.** An add-on of a coding agent cannot reach the
  server once its session closes. So it says every few minutes that its timers
  are still in use (`keep_timers`), and the server notes when, and the time
  credited until then (`timer_leases`, server-only). After ten minutes of
  silence the banker's loop ends the timer at that noted moment, with that
  time. For the first ten minutes after the server starts it ends none: nobody
  could reach it before. A timer that was never kept this way runs until
  someone stops it. While the silent timer still ran, others ran beside it at
  their smaller share; that is not corrected.
- **A stop beats a late beat.** The rule that ignores `heartbeat_at` and
  `owner_device_id` on a stopped entry covers the banker too.
- **Handover.** If the api is down for more than 120 s, or MCP is switched off
  (`MCP_RESOURCE` removed) while such a timer runs, the banker no longer
  beats, and the first app that looks claims the entry — the normal handover.
  From then on the app owns and banks it, and the banker leaves it alone: it
  banks only `ai-assistant` entries.
- **Known limit.** A device whose clock runs more than two minutes ahead of
  the server sees the server's heartbeat as stale and claims the entry, as it
  would claim another device's.

## Rejected changes

PowerSync applies a downloaded checkpoint only when the upload queue is empty.
One permanently rejected op left in the queue would stop downloads as well as
uploads, forever. The SDK even reports that state as connected and
downloading, with no download error; only `upload_error` is set.

So the connector never leaves a rejected op in the queue. It records it, then
completes the transaction.

Completing has a side effect. The next checkpoint makes the device match the
server: a rejected insert is deleted locally, and a rejected edit is rolled
back. The user sees their change disappear. That is why rejected changes are
kept in `sync_rejections`, and why they are written **before** `complete()`,
in the same `upload_data()` call:

- Each row stores the table, row id, operation, the op's data, the code and the
  reason, and a JSON snapshot of the whole local row as it was at that moment.
  A `PATCH` alone names only the changed columns and a `DELETE` only the id, so
  the snapshot is often the only full copy left.
- An identical undismissed rejection is not recorded twice. That covers a
  crash between recording and completing.
- A rejected `409` insert is taken off the device at once, not left for the
  checkpoint. The checkpoint brings the winning row, and applying it while the
  loser is still there would trip the same local unique index and fail every
  checkpoint after it. The row's local descendants go with it; each is
  recorded too (`its parent was refused`), and their queued ops are dropped.
- `sync_rejections` has no triggers, so recording never queues an upload.

The UI lists them under Settings → Account, _Changes the server did not save_,
and shows a count in the status bar. The wording says the change was removed
from this device, because that is what the user saw. One line per row: every
kept change of a row is folded into its newest, with a count — a rebuild keeps
each queued change, and a running timer alone queues one every 15 seconds.
Each line can be dismissed (the whole row's changes), copied as JSON, or, when
a snapshot of the row was taken, _restored_: the row is written back as the
snapshot has it (`restoreRejection` in `src/sync/rejections.ts`,
`rejections::restore` on the desktop), as a local write that the triggers
queue like any other, so the row as it last was reaches the server after all.
A row still here takes the snapshot's values; a missing one is inserted;
columns of an older build are left out. It refuses when the row's parent is
not on this device (`PARENT_MISSING:<table>`: restore that one first) and
when there is no snapshot (`NOTHING_TO_RESTORE`). The restored row's other
kept changes are dismissed with it.

A `402` means the account's limits refused the change, not that it was wrong:
the same change goes through once the account's capabilities allow it. It is
sent only to a server that has limits set (see
[Account capabilities](capabilities.md)); with none, nothing is ever refused
this way. Nothing in the protocol changes for it: the connector treats it like
any other rejection, so the change is recorded, completed and, with the next
checkpoint, removed from the device.

The app knows the account's plan (`src/stores/plan.ts`, from `GET /account`,
kept for offline use) and blocks the same changes first, with its upgrade
window, so a refusal is rare: a stale offline copy of the plan, or another
device. A `402` shows under _Changes the server did not save_ as "needs a paid
plan", with _Upgrade_ in place of _Restore_. Once the account's limits rise,
the app restores every kept `402` change by itself, parents first
(`src/capabilities/restorePlanRefusals.ts`). Builds before protocol 12 knew
none of this, so `MIN_PROTOCOL` is 12: they get `426` and pause sync with
"update the app".

Changes that were never sent land in the same table with code `0`. See
[Leaving sync](#leaving-sync-resyncing-and-rebuilding).

### Sync status

The controller (`sync/controller.rs`) turns the SDK's status into one of:
`off`, `connecting`, `online`, `offline`, `paused`, `signin`, `stuck`,
`switched`. Network errors, `5xx` and `429` count as `offline` however long they
last. A refused sign-in is `signin`. Any other error that lasts 120 s is
`stuck`, and the UI offers _Resync from the server_. Upload errors are judged
by whether the queue shrinks, since the SDK clears `upload_error` during each
retry.

### Sync details

The sync button in the status bar opens the sync details
(`src/components/sync/SyncPanel.vue`); `/sync` shows them as a page. The overview explains the status in
plain words and lists what happened since the app started. The store builds
that list from the published status (`src/sync/syncLog.ts`), so both
platforms tell the same story; it is not stored.

Seven clicks on the app version at their foot unlock expert mode, which
reads `diagnostics()` from the platform every 3 s:
`sync_diagnostics` (`src-tauri/src/sync/diagnostics.rs`) on the desktop,
`SyncController.diagnostics` (`src/sync/diagnostics.ts`) on the web. It
holds the stream's state, each error with its kind and since when it shows,
the markers, the addresses, and the oldest 100 entries of the upload queue.
It never holds a token. "Copy diagnostics" also leaves out the queued rows'
contents and the account id (`src/sync/diagnosticReport.ts`).

## Version skew

Two directions, and a way out.

**An old app receives a newer server's columns.** PowerSync's protocol is
schemaless, and the rules select `*`. A column this build does not declare
lands in `_extra` through PowerSync's `PendingStatementValue::Rest`. A local
edit cannot strip it: the local table is the real row, and the upload names
only the columns that changed.

**An old app writes.** The API writes only the columns it was sent, so an old
app cannot null a column added after it shipped.

**So an old app keeps syncing.** The server takes every protocol from
`MIN_PROTOCOL` up to `PROTOCOL_VERSION`. A new column bumps
`PROTOCOL_VERSION` only; apps on the older version go on syncing without an
update. `MIN_PROTOCOL` rises only for a change an older app cannot live
with, such as a renamed or dropped column, or a dropped unique index the
older app still enforces locally (protocol 11). The `426` body and `GET /sync/status` both
name the range (`minProtocol`, `protocol`), so an app can tell whether it
or the server is the one out of date.

**Rules for changing the Postgres schema.**

1. Additive only, while any supported app version might still send the column.
2. Every new column has a default. Older apps will not send it.
3. Retiring a column takes two releases: stop writing it, wait, then drop it.

**Rules for changing a synced table locally.**

- Adding a column to a raw table gives existing rows `NULL`, not the synced
  value. The migration that adds a column must fill it from `_extra` in the
  same step.
- The triggers bake in each table's column list when they are created. The
  controller reinstalls them at every launch (`SyncController::resume`), so a
  new column is uploaded and diffed after an update.

**The protocol version is the escape hatch.** It travels in `X-Sync-Protocol`.
It is not the local `schema_version`, which also changes for harmless local
changes like an index and must never lock a device out.

When the API answers `426`, the connector pauses sync and the pause is saved in
`settings.json`. A relaunch does not reconnect, fail and show the banner again:
it asks `GET /sync/status` first, and connects only when the server's range
takes this build's protocol, clearing the pause. The desktop app also asks
every hour while paused (`end_a_protocol_pause_when_taken` in
`src-tauri/src/lib.rs`), so a server that learns to take an older app, or a
self-hosted server that is updated, ends the pause by itself. Until then the
status reads `paused` and tells the user to update the app. Since every
change made meanwhile stays on the device, a banner across the app
(`SyncPausedBanner.vue`) says so and counts the waiting changes; the web app
offers to load the new version there, which is all it takes.

`server/tests/schema_consistency.rs` guards this. It fingerprints the synced
columns of `schema.sql` (minus `_extra` and `sync_rejections`) and pins the
fingerprint to the protocol number both sides use. Change a synced column
without bumping `PROTOCOL_VERSION` and `PROTOCOL` together, and updating the
test's expected values, and the build fails. The fingerprint cannot tell a
safe additive change from an unsafe one, on purpose: it makes a person decide.
The same file checks that Postgres mirrors every app column.

## First sign-in

After signing in, the frontend calls `sync_prepare`. It returns:

- `alreadyEnabled`: triggers are installed, so this device already syncs.
- `localRows`: synced rows on this device (see below).
- `serverHasData`: from `GET /sync/status`. Asked only when sync is not already
  on, so a device offline at launch can still connect.
- `switchedFrom`: the account that turned sync on here, if it is not the one
  signing in.

`decideFirstRun` in `src/stores/account.ts` picks one of three choices:

| Situation                                          | Choice                                                         |
| -------------------------------------------------- | -------------------------------------------------------------- |
| Another account turned sync on here, local rows    | Ask: _Keep the server's copy_ or _Cancel_ only                 |
| Another account turned sync on here, no local rows | Discard                                                        |
| Sync already on                                    | Connect                                                        |
| No local rows, account has data                    | Discard                                                        |
| No local rows, account empty                       | Upload                                                         |
| Local rows, account has data                       | Ask: _Upload and merge_, _Keep the server's copy_, or _Cancel_ |
| Local rows, account empty                          | Upload                                                         |

- **Connect** installs the triggers without a back-fill. It refuses if the
  device holds rows the account does not have.
- **Upload** installs the triggers and queues every local row, in one
  savepoint. Each row becomes a `PUT` with `"backfill"` metadata, in table
  order, and tasks shallowest first, so the server never sees a child before
  its parent. Soft-deleted rows are included: a tombstone is how the server
  learns about a delete made before sign-in. The server's back-fill rule keeps
  newer server data. Creating triggers does not queue existing rows, which is
  why the back-fill exists.
- **Discard** wipes the synced tables while no triggers exist, so nothing
  uploads, then installs the triggers. `sync_rejections` is kept. If another
  account's sync is still on, it is signed out first and its waiting changes
  are kept as rejections.

Merging is never silent. Ids do not collide, so merging two sets of data
leaves duplicates, like two default workspaces. The dialog says so, and
_Keep the server's copy_ asks for a second confirmation.

The account that turned sync on is saved in `settings.json`. At launch, if a
different account is signed in, the controller does not connect the old
triggers and queue with the new account's token. The status reads `switched`
and the user chooses.

### The auto-created Default workspace

The app needs at least one workspace. On launch, `App.vue` calls
`ensureDefault()`, which creates a workspace named _My Workspace_ when none
exists. So a brand-new install is not empty.

`local_row_count` (`sync/backfill.rs`) counts that workspace as zero when it is
the only synced row and is untouched: same name, no hourly rate, and
`updated_at` equal to `created_at`. Renamed or given a rate, it counts.

So a fresh install signing into an account with data takes **Discard**. The
account's workspaces arrive without a local default beside them. A fresh
install signing into an empty account takes **Upload**, and the default
becomes the account's first workspace. After an account switch, even an
untouched default belongs to the previous account and is never uploaded.

`ensureDefault()` must not run while the first sync is still pending, or it
would create a default just before the account's own workspaces arrive.
`App.vue` asks `sync_first_sync_pending`, a plain database read that does not
race the controller's start-up. It is true while triggers are installed and
either no full checkpoint has been applied yet (`ps_sync_state`), or a failed
rebuild left the device needing a resync. The default is created once the
answer turns false.

`ensureDefault()` reads the workspaces itself, anew. A read that fails or that
began before the first sync landed must not count as "none": the default would
appear beside the account's own.

## Leaving sync, resyncing and rebuilding

Nothing in the upload queue is dropped silently.

- **Sign out** disconnects, removes the triggers and runs
  `powersync_clear(0)`, which forgets PowerSync's server state. Local rows
  stay, without their task numbers. If changes are waiting, it refuses with `PENDING:<n>`. The UI then
  offers _Upload first_ or _Sign out anyway_; the latter copies each waiting
  change into `sync_rejections` with code `0`.
- **Resync from the server** is the cure for a stuck device. It clears
  PowerSync's state, keeps the triggers and rows, and connects again. Forced,
  a waiting insert is queued again as a back-fill of the row as it is now; a
  waiting edit or delete is kept with code `0`, because the server's copy
  replaces it.
- **Rebuild database** while signed in also clears PowerSync's state.
  Otherwise the empty tables would believe they are fully synced and never
  download again. If that clear fails after the tables are dropped, a
  needs-resync flag is saved in `settings.json`, sync stays off, and the status
  reads `stuck` until a resync.
- **Wipe all data** is refused while triggers are installed. Each delete would
  otherwise upload and erase the account on every device.
- **Delete all data in the account** is what Settings › Danger zone offers
  while signed in, on the web and the desktop. It refuses while this device
  has changes waiting to upload. Then `DELETE /sync/data`, with
  `{"confirm": "delete all my data"}` in the body, deletes every synced row of
  the user and their change log in one transaction; integration keys stay.
  Then this device rebuilds its database (forced), which forgets the server's
  state and downloads again: nothing. Other devices lose the rows as the
  deletes reach them through PowerSync. A device that still had changes
  waiting sends them later: an edit of a deleted row is refused as usual, a
  new row is kept.
- **Delete account** sits below it, shown only when `GET /account` says
  `canDeleteAccount` (the server has `LOGTO_ADMIN_CLIENT_ID`). It refuses
  while changes wait to upload, like the above. Then `DELETE /account`, with
  `{"confirm": "delete my account"}`, deletes everything `DELETE /sync/data`
  does plus the integration keys, API keys and capabilities, in one
  transaction, and then the user in Logto. Should Logto fail, the answer is
  `502` with the data already gone; the same request again finishes. Then
  this device signs out (forced) and wipes its data. Another device still
  signed in keeps working until its access token expires; anything it
  uploads in that time belongs to a user who no longer exists.

## Schema migrations

Local migrations live in `src-tauri/migrations/`, run by
`src-tauri/src/migrations.rs`. Server migrations live in `server/migrations/`
and are run by sqlx when the API starts.

**The local runner.**

- The file's version is in a `schema_version` table. A file without it is
  version 0.
- Each migration runs in its own `BEGIN IMMEDIATE` transaction and bumps the
  version in that transaction. A failure rolls back and leaves the file as it
  was. `IMMEDIATE` stops two processes sharing one file from applying the same
  migration twice.
- A file newer than the build is refused, with both versions in the message,
  unless the newer build said older ones may open it (below).
- Nothing is ever destroyed automatically. Rebuilding stays a button the user
  presses, and is refused on a file a newer build wrote.

**Older builds and newer files.** Every migration says whether a build that
stops before it can keep working on the file (`older_builds` in
`MIGRATIONS`): `CanOpen` for a migration that only adds a table, a nullable
column or one with a default, or an index; `Refused` for anything else (a
rebuilt table, a renamed or dropped column, a new NOT NULL column without a
default, a column whose meaning changed). The runner records in
`schema_compat` the oldest version a build must know to open the file: the
newest `Refused` migration the file has. A build older than the file but not
older than that opens it as it is, migrates nothing and writes neither table;
the app says so in a notice until the user updates. Older builds still refuse
a file that records no floor, which is every file before this existed.

An older build that opened such a file downloads a column it does not know
into `_extra`, like any server column it does not name. When a build that
knows the column opens the file again, `src-tauri/src/sync/extra_columns.rs`
moves those values into their columns, before sync connects and without
queueing them for upload. Rows of a table the older build did not know wait
in `ps_untyped` (see below).

**When a newer build's file is refused**, the error screen
(`NewerDatabaseActions.vue`) offers the ways out: check for an update and
install it, show the file, or set the file aside (renamed to
`<name>-schema-v<N>-<time>.db` beside it, with its sidecars) and restart with
an empty database, which sync then fills again.

**Migration 1 is frozen.** `src-tauri/migrations/0001_initial.sql` is the
schema as it stood when real migrations began (edition 6), and a test pins its
text. Migration 1 runs it and stamps edition 6 into `baseline_revision`.
A file from a development build with an older edition is refused at start:
no migration can bring it up to date, and the message says to move the file
aside.

**Adding a change.** A new `src-tauri/migrations/NNNN_name.sql`, listed in
`MIGRATIONS` as the next version with its `older_builds`, plus the same change in
`src/storage/schema.sql`. That file stays the full current schema: sync reads
the synced tables' columns from it, and the web app and a sync rebuild create
their tables from it. The test `the_migrations_and_schema_sql_build_the_same_tables`
fails until the migrations and `schema.sql` agree. `MIGRATION_MODE` is
`Release`: a failed migration names itself and asks for a report, since
moving the file aside would lose the user's data.

**The web app's database rebuilds instead of migrating.** It creates its
tables from `schema.sql` with `CREATE TABLE IF NOT EXISTS`, which never changes
a table that exists. Its rows are a synced copy of the account, though, so
`src/sync/schemaStamp.ts` stamps the database with a fingerprint of the
`schema.sql` that built it (comments left out). On opening, a database built
from another one is rebuilt before sync connects: tables afresh, sync state
cleared, everything downloaded again. A browser database from before the
stamp is rebuilt once.

Changes still waiting to upload go up **before** the rebuild
(`src/sync/web/schemaUpgrade.ts`): the new build drains the queue through the
connector itself, outside PowerSync's loop, with its own protocol version —
the server takes the old-shaped ops, since its migrations only add columns.
A tab that was paused for days (see [Version skew](#version-skew)) thus loses
nothing by updating. Only when the upload fails — no connection, a refused
sign-in, a server older than the app — does a dialog in front of the app
(`SchemaUpgradeDialog.vue`) ask: try again, or keep what is left. Kept, the
remaining changes land in the not-saved list with the row as it was
(`rebuildForSchema`), from where each can be restored.
The upload runs only when the queue is the signed-in account's (the
`enabledFor` marker is unset or names it): another account's queue, left by a
session refused in the background, never goes up with this one's token and is
kept instead, as `resume` would refuse it. The not-saved list itself survives
the rebuild, so what the upload just before it refused stays listed.

A migration step written in Rust receives the runner's open transaction. It
must not start its own; use `SAVEPOINT` for an inner unit of work.

Changing a synced table touches three places: a local migration (filling a new
column from `_extra`), a server migration (additive, with a default), and the
protocol fingerprint in `server/tests/schema_consistency.rs`.

**A new synced table** reaches installed desktop builds that do not know it
yet: they download its rows anyway, and PowerSync parks them in
`ps_untyped` — moved out only for its own view tables, never for raw tables,
and never downloaded again. So `db::open` hands every parked row of a known
synced table to `src-tauri/src/sync/untyped.rs`, which moves it into its
table before sync connects: parents first, in one transaction, with the CRUD
triggers lifted so the rows are not queued to go back up. The web app needs
nothing: a changed `schema.sql` rebuilds its database and downloads again.

## The PowerSync SDK

The client uses the `powersync` crate directly, pinned at `=0.1.1`, not the
Tauri plugin. The plugin makes JavaScript open the database; the crate lets
Rust own it, which the app already did. The SDK is alpha: treat any version
bump as its own change, with the full test suite.

Up to 0.0.7 the client worked around two SDK defects: `disconnect()` did not
stop the download side, which reconnected by itself with the connector it
kept, and `connect()` did not upload a change queued while disconnected. 0.1
has neither (issue #51), so each start now builds a new connector, and a halt
simply disconnects. Tests pin both down: `after_a_halt_nothing_reaches_the_api`
and `a_change_queued_while_halted_uploads_on_restart_without_another_write`
(`src-tauri/src/sync/controller_tests/reconnect.rs`).

One guard stays, and it is not about the SDK: a halt must take effect the
moment it begins. `disconnect()` takes a moment, and so does what a halt waits
for before it; an upload that starts in between would send the queue of an
account just signed out with the new account's token, or an edit a resync is
about to set aside. So each start is a _turn_ (`Turns` in
`src-tauri/src/sync/connector.rs`): every halt and every pause ends the
current turn first thing, and a connector of an ended turn refuses every call.
That also covers a start racing a pause (`426`), which ends the turn from
inside an upload, outside the controller's lock.

Related constraints of the same SDK:

- `powersync_sqlite_nostd` runs `bindgen`, so building needs `libclang`. See
  [building.md](building.md).
- `rusqlite` must be 0.39 with `bundled`, the version the SDK links against.
- Reads and writes are async only, so every database command is async.
