# Task numbers: a short #12 per project

Date: 2026-12-06. Status: approved by the owner's stand-in (owner's decisions, plus calls made for
the owner while away; marked below). Issue: #179.

## Why

People and agents need a short, stable way to name a task. In a chat,
"#3 is done" is quicker and safer than quoting a title, and nobody types a
UUID. An agent that reads "close #3" has to turn it into the one task it
means, without guessing between similar titles.

## What it is

Every task has a **number**, unique within its project, like an issue
number on GitHub: `#1`, `#2`, `#3`. Numbers are handed out by the server
only. A task without a number yet shows none.

## Goals

- Every task (timed and to-do) gets a number per project.
- The number is stable: it never changes while the task stays in its
  project, and is never reused, not even after a delete.
- To-do cards show it as a small `#12` in the top-left corner.
- Agents can turn "#3 in project X" into the task through MCP and REST,
  and see the number in every task they read or create.

## Non-goals

- Showing the number on timed task cards, in guest/share views, in the
  task player or anywhere else in the app. (Owner: only on to-dos.)
- Finding a task by typing `#12` into the app's search, palette or list
  filter. (Call for the owner: a follow-up issue.)
- Numbers on devices that never sync: signed out, local-only desktop,
  demo. They show nothing. (Owner.)
- Letting a user or client choose or edit a number.

## Anti-goals

- A number that changes after it was shown. Showing nothing is always
  better than a number that later turns out wrong.
- Two tasks with the same number in one project.

## Decisions

### Owner's

- Per project. `#3` in one project and `#3` in another are different tasks.
- Only the server assigns numbers; clients never write them, because
  devices that are offline would clash.
- No number yet: the card shows nothing (no dash, no placeholder).
- Never reused, also not after a delete. Gaps are fine.
- Moving a task to another project gives it the next number there.
- Existing tasks are numbered per project in creation order
  (`created_at`, then `id`).
- Only to-do cards show it, as a small `#12` in the top-left corner.

### Made for the owner while away (by a stand-in reviewer)

- Counter in a separate server-only table (approach Q1-B below).
- `number` is a normal declared column on clients; the server strips it
  from every upload (Q2-A).
- Agents resolve a number with one `list_tasks` call (Q3-A).
- No `#12` search in the app in this change (Q4).
- The label sits at the top of the left lane, above the star (Q5).
- `create_task` answers with the new number.
- Backfill numbers every task, live and soft-deleted, in creation order,
  so a restored task already has its number (gaps are fine).
- A first sign-in from a local-only device numbers its tasks in upload
  order (back-fill: parents first, then local row order). A number only
  has to stay the same once shown; it need not match creation order.
- "Delete all my data" also deletes the user's counters: after a full
  wipe, numbering starts again at #1.

## Approaches considered

**Where the counter lives.**

- A. `projects.last_task_number`. Every task created also updates its
  project row, which then re-syncs to every device, and the clients must
  mirror or exclude one more column.
- **B. A table `task_number_counters (project_id PRIMARY KEY, last_number)`
  on the server only (chosen).** Not in the PowerSync publication, not in
  the client schema. This is GitLab's `internal_ids` pattern.
- Rejected outright: a generated column (sees only its own row) and
  `row_number()` at read time (numbers would shift when tasks move, or
  when an offline task with an older `created_at` syncs late).

**How clients get the number.**

- **A. A normal column in `src/storage/schema.sql` (chosen).** It is typed
  and queryable. Clients do send it (as null in an insert's PUT, possibly
  stale in a back-fill), so the server strips it from every op.
- B. Not declared; read from `_extra` with `json_extract`. No protocol
  bump, but invisible to types and hacky.
- C. Declared, but kept out of upload triggers and back-fill in both the
  Rust and TS sync code. More places to change for the same result as A.

**How agents address a task by number.**

- **A. `list_tasks` gets an optional `number` filter that needs
  `project_id`; every task result carries `number` (chosen).** One extra
  call for an agent, nothing else changes.
- B. Every tool that takes `task_id` also accepts `project_id` + `number`.
  About 13 tools and their descriptions change.
- C. `task_id` accepts `"#3"` when `project_id` is passed too. Overloads
  one parameter with two meanings.

## Design

### Server (Postgres)

New migration `server/migrations/0031_task_numbers.sql`:

- `ALTER TABLE tasks ADD COLUMN number BIGINT;` (nullable: a task can
  exist briefly without one only inside the transaction; after the
  migration every row has one).
- `CREATE TABLE task_number_counters (project_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL, last_number BIGINT NOT NULL)`, indexed on
  `user_id`. Not added to the publication. The trigger fills `user_id`
  from `NEW.user_id`.
- Backfill: number every existing task per project with
  `row_number() OVER (PARTITION BY project_id ORDER BY created_at, id)`,
  then fill the counter with each project's highest number. Tasks are
  soft-deleted (`deleted_at`) and can be restored, so the backfill numbers
  every row, live and deleted alike. A restored task keeps its number.
- Unique index on `(project_id, number)` as a safety net.
- Trigger function (PL/pgSQL), `BEFORE INSERT OR UPDATE OF project_id,
  number ON tasks`:
  - **Insert:** if a row with `NEW.id` already exists (an
    `INSERT ... ON CONFLICT` for a row that is already there: back-fill,
    resync, restore), set `NEW.number` to that row's number and do not
    touch the counter. Otherwise take the next value:
    `INSERT INTO task_number_counters (project_id, last_number)
    VALUES (NEW.project_id, 1) ON CONFLICT (project_id) DO UPDATE SET
    last_number = task_number_counters.last_number + 1 RETURNING
    last_number`. The row lock makes concurrent inserts into one project
    wait for each other.
  - **Update** (only `UPDATE OF project_id, number`): if `project_id`
    changed, or `OLD.number` is null (defensive), take the next value in
    the (new) project. Otherwise `NEW.number := OLD.number`, so nothing can
    change it.
- This is the first trigger in `server/migrations`; it is in SQL so that
  every write path (upload, MCP, REST, tests) gets it.

### Server (upload path)

- `number` stays in the column allowlist (`schema::load`), so the schema
  consistency test still mirrors the client schema.
- `apply::rules::adjust` strips `number` from every op on `tasks`, the way
  `deleting_wins` drops `deleted_at`. A PATCH that has no columns left
  after that is a no-op that succeeds (it must not become an empty `SET`
  or a 400).
- `DELETE /sync/data` (`server/src/routes/account_data.rs`) also runs
  `DELETE FROM task_number_counters WHERE user_id = $1`.
- `PROTOCOL_VERSION` and the clients' `PROTOCOL` go up by one together,
  and the column fingerprint pin in `server/tests/schema_consistency.rs`
  is updated (rules in `docs/sync.md`). `MIN_PROTOCOL` stays: the column
  is additive.

### Clients (web and desktop)

- `src/storage/schema.sql`: `number INTEGER` on `tasks`, after `my_day`,
  with the usual comment naming the migration.
- Desktop migration `src-tauri/migrations/0019_task_numbers.sql`, version
  19 in `MIGRATIONS`: add the column and fill it from `_extra` in the same
  step, then remove it from `_extra` (as migration 18 does). The web app
  rebuilds its database on the schema change.
- `src/sync/__fixtures__/raw-tables.json` updated.
- `Task.number?: number | null` in `src/domain/types.ts`; `mapTask` and the
  memory adapter carry it. Optional, so the many test literals need no
  change. Local inserts never set it.
- Moving a task to another project locally sets its `number` to null in
  the same write, so the card shows nothing until the server's new
  number syncs back. (The server strips the value; it only clears the
  local copy.)

### App

- `TaskCard.vue` → `TaskStarLane.vue` (to-do only): when `task.number` is
  set, a small muted `#12` at the top of the lane, above the star. It
  takes no space when there is no number, and never moves the title.
- Accessible name: the visible text is enough for sighted users; screen
  readers get "Task 12" / "Aufgabe 12" via i18n (`src/i18n/index.ts`, both
  languages).
- Checked with `pnpm audit:phone --states` at 390, 360 and 320 px.

### MCP and REST

- `TaskRow` (`server/src/ops/reads.rs`) gains `number`, filled by
  `reads::tasks` and `reads::task`; `lists::task_json` passes it on.
  Regenerate `server/.sqlx`.
- `ListTasks` gains `number: Option<i64>`. It needs `project_id`; without
  it the call is refused with a message saying so. REST picks it up
  automatically as a query parameter.
- `create_task` reads the task back and answers with `number`.
- Tool descriptions: `list_tasks` says that "#3" in a project is found with
  `project_id` and `number: 3`; task results mention `number`.
- `docs/rest-api.md` and the REST examples in `rest/table.rs`.
- Guest views (`ops/guest.rs`) unchanged.

## Tests

Server:

- New task gets the next number in its project; the first task in a new
  project gets 1; two projects count independently.
- A client-supplied `number` (insert PUT, PATCH, back-fill PUT) never
  changes the stored number and never moves the counter.
- A PATCH with only `number` succeeds and changes nothing.
- Moving a task assigns the next number in the target project; moving it
  back gives yet another new number.
- A deleted task's number is not reused; a restored task keeps its number.
- `DELETE /sync/data` removes the user's counters (and only theirs).
- The migration backfill numbers existing tasks (live and deleted) in
  creation order and sets the counter.
- `list_tasks` with `project_id` + `number` finds the task; `number`
  without `project_id` is refused; task results and `create_task` carry
  `number`. Same through REST.

Clients:

- Desktop: migration 19 and `schema.sql` build the same tables; the
  `_extra` fill works.
- `TaskStarLane`/`TaskCard`: shows `#12` for a to-do with a number, nothing
  without one, nothing on a timed card.
- Storage: `mapTask` reads `number`; moving a task clears it locally.

## Also in this change

- A `CHANGELOG.md` line under "Unreleased".
- `pnpm test`, `pnpm lint`, `pnpm build`, `cargo test` in `server/` and
  `src-tauri/` (`cargo fmt`, `clippy -D warnings`). The full suites run on
  the CI runner through a draft PR.

## Notes from the approval

- In migration 0031: backfill first, then the unique index, then the
  trigger, so the trigger never renumbers existing rows.
- If moving a parent task also moves its subtasks, the local move clears
  `number` on those subtasks too (they get new numbers on the server).
  Test it.

## Left to the builder

- Exact SQL of the trigger and backfill, and whether it is one function or
  two.
- The exact error text for `number` without `project_id`.
- The label's exact size and colour, within "small and muted".
