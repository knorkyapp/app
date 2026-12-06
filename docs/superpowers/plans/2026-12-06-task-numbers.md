# Task Numbers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every task gets a stable number per project (`#12`), assigned only by Postgres, shown on to-do cards and usable by agents through MCP and REST.

**Architecture:** A Postgres trigger takes the next value from a server-only counter table on insert and on a project move; the upload path strips any client-sent `number`. Clients declare `number` as a normal synced column and only read it. Agents resolve `#3` with `list_tasks(project_id, number)`.

**Tech Stack:** Postgres 16 (PL/pgSQL trigger), Rust (axum, sqlx `query!` with the offline cache in `server/.sqlx`), PowerSync, Vue 3 + TypeScript, Tauri (SQLite migrations).

**Spec:** `docs/superpowers/specs/2026-12-06-task-numbers-design.md` (issue #179). Read it before any task.

## Global Constraints

- Column name `number` on `tasks` (Postgres `BIGINT`, SQLite `INTEGER`), nullable.
- Counter table `task_number_counters (project_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, last_number BIGINT NOT NULL)`, server only, not in the publication.
- Server migration `server/migrations/0031_task_numbers.sql`; desktop migration `src-tauri/migrations/0019_task_numbers.sql`, version 19. Applied migrations never change.
- Sync protocol goes from 16 to 17 in all three places (`server/src/routes/upload.rs` `PROTOCOL_VERSION`, `src-tauri/src/sync/http.rs` `PROTOCOL`, `src/sync/api.ts` `PROTOCOL`); `MIN_PROTOCOL` stays 13.
- Clients never set a number; local inserts leave it null. A task without a number shows nothing.
- Every user-facing string goes through `src/i18n/index.ts`, English and German.
- No mention of any private repo, website or blog in this repo's files, commits or PR.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; no session link.

## Review Focus

1. A resync/back-fill PUT for an existing task (same id, maybe stale `number`): number and counter must not change. → Task 2 test `resync_put_keeps_number_and_counter`.
2. A move to another project and back: a new number each time, never the old one; restored tasks keep theirs. → Task 2 tests.
3. Two users whose projects are unrelated: counters and "delete all my data" touch only the caller's rows. → Task 2 test `delete_all_data_removes_only_own_counters`.
4. A desktop that synced old rows: migration 19 must move `number` out of `_extra` so the card shows it right after update. → Task 1 test.
5. `list_tasks` with `number` but no `project_id` must refuse, not return a random project's #3. → Task 3 test.

---

### Task 1: The column across the sync contract

**Files:**

- Create: `server/migrations/0031_task_numbers.sql`
- Create: `src-tauri/migrations/0019_task_numbers.sql`
- Modify: `src-tauri/src/migrations.rs` (`MIGRATIONS`, add version 19)
- Modify: `src/storage/schema.sql` (tasks: `number INTEGER` after `my_day`, comment "migration 19 adds it after `my_day`")
- Modify: `src/sync/__fixtures__/raw-tables.json` (regenerate from the Rust output)
- Modify: `server/src/routes/upload.rs`, `src-tauri/src/sync/http.rs`, `src/sync/api.ts` (protocol 17)
- Modify: `server/tests/schema_consistency.rs` (`EXPECTED_PROTOCOL = "17"`, new fingerprint)
- Test: new `server/tests/task_numbers.rs` (migration backfill), the migration tests in `src-tauri/src/migrations.rs`

**Interfaces:**

- Produces: column `tasks.number`; table `task_number_counters`; trigger function `assign_task_number()` with trigger `tasks_assign_number` (`BEFORE INSERT OR UPDATE OF project_id, number ON tasks FOR EACH ROW`); unique index `tasks_project_number` on `(project_id, number)`.

- [ ] **Step 1: Write the failing tests.**
  - Server `migration_numbers_existing_tasks_in_creation_order`: on a database migrated to 0030, insert three tasks in project P (created_at t2, t1, t3; one soft-deleted) and one in Q; run 0031; expect P's numbers by created_at = 1, 2, 3 (the deleted one included), Q's = 1, and counters P = 3, Q = 1. If the harness cannot stop at 0030, run the backfill statement of 0031 against rows whose `number` was nulled, as a function the migration also uses.
  - Desktop: `the_migrations_and_schema_sql_build_the_same_tables` passes; new `migration_19_moves_number_out_of_extra`: a row with `_extra = '{"number":7}'` ends with `number = 7` and `_extra` null.
- [ ] **Step 2: Run them, confirm they fail.** `cargo test --manifest-path server/Cargo.toml --test task_numbers`; `cargo test --manifest-path src-tauri/Cargo.toml migrations`.
- [ ] **Step 3: Write migration 0031.** Order: add column → create counter table (+ index on `user_id`) → backfill all rows with `row_number() OVER (PARTITION BY project_id ORDER BY created_at, id)` → fill counters with `max(number)` and the project's `user_id` → `CREATE UNIQUE INDEX tasks_project_number ON tasks (project_id, number)` → trigger function and trigger. The function:
  ```sql
  -- next value for a project; the row lock makes concurrent callers wait
  INSERT INTO task_number_counters (project_id, user_id, last_number)
  VALUES (NEW.project_id, NEW.user_id, 1)
  ON CONFLICT (project_id) DO UPDATE SET last_number = task_number_counters.last_number + 1
  RETURNING last_number INTO NEW.number;
  ```
  On INSERT: if `SELECT number FROM tasks WHERE id = NEW.id` finds a row, use its number and skip the counter. On UPDATE: take the next value when `NEW.project_id IS DISTINCT FROM OLD.project_id` or `OLD.number IS NULL`, else `NEW.number := OLD.number`.
- [ ] **Step 4: Desktop migration 0019 and `schema.sql`.** `ALTER TABLE tasks ADD COLUMN number INTEGER;` then fill from `json_extract(_extra, '$.number')` and remove the key, exactly as `0018_task_star_my_day.sql` does. Add it to `MIGRATIONS`.
- [ ] **Step 5: Protocol 17 in the three places; regenerate `raw-tables.json` and the fingerprint** (the failing tests print the new values; follow the steps the schema test prints).
- [ ] **Step 6: Run** the two commands above plus `cargo test --manifest-path server/Cargo.toml --test schema_consistency` and `pnpm vitest run src/sync`. Expected: PASS.
- [ ] **Step 7: Commit** `feat(sync): tasks.number column, server-assigned per project`.

### Task 2: Only the server sets numbers

**Files:**

- Modify: `server/src/apply/rules.rs` (`adjust`: strip `number` on `tasks`, new fn `server_assigned(op) -> ValidOp`)
- Modify: `server/src/routes/account_data.rs` (delete the user's counters)
- Test: `server/tests/task_numbers.rs` (upload harness from `server/tests/common/upload.rs`), unit test in `rules.rs`

**Interfaces:**

- Consumes: Task 1's column, counter table and trigger.
- Produces: nothing new for later tasks.

- [ ] **Step 1: Write the failing tests** (upload harness; `row()` now includes `number`):
  - `new_tasks_count_up_per_project`: P gets 1, 2; Q gets 1.
  - `client_number_is_ignored_on_insert`: PUT with `number: 99` → stored 1.
  - `resync_put_keeps_number_and_counter`: PUT the same id again with `number: 5` → still 1, counter still 1.
  - `patch_with_only_number_changes_nothing`: PATCH `{number: 42}` → 200, number unchanged.
  - `moving_assigns_next_number_in_target`: P has #1, #2; Q has #1; move P#2 to Q → 2 in Q; move it back → 3 in P.
  - `deleted_number_is_not_reused`: delete P#2, create → 3. `restored_task_keeps_number`: restore P#2 → still 2.
  - `delete_all_data_removes_only_own_counters`: users A and B; `DELETE /sync/data` as A → A's counters gone, B's kept.
  - Unit: `server_assigned_drops_number_only_on_tasks`.
- [ ] **Step 2: Run, confirm the strip and delete tests fail** (`cargo test --manifest-path server/Cargo.toml --test task_numbers`).
- [ ] **Step 3: Implement.** In `adjust`, before `deleting_wins`, `op.values.retain(|(c, _)| c != "number")` when `op.table == "tasks"`. An op left with no values still applies (the PATCH sets only `server_updated_at`). In `account_data.rs` add `DELETE FROM task_number_counters WHERE user_id = $1` next to the share-link deletes.
- [ ] **Step 4: Run, expect PASS**, plus `cargo test --manifest-path server/Cargo.toml --test upload --test account_data`.
- [ ] **Step 5: Commit** `feat(server): strip client task numbers, clear counters with the account data`.

### Task 3: Numbers for agents (MCP and REST)

**Files:**

- Modify: `server/src/ops/reads.rs` (`TaskRow.number: Option<i64>`, SQL in `tasks` and `task`, `TaskFilter.number`)
- Modify: `server/src/ops/args.rs` (`ListTasks.number: Option<i64>`, doc comment)
- Modify: `server/src/ops/lists.rs` (`task_filter`: refuse `number` without `project_id`)
- Modify: `server/src/ops/tasks.rs` (`create_task` answer includes `number`, read back after insert)
- Modify: `server/src/mcp/server.rs` (`list_tasks` description), `server/src/rest/table.rs` (examples), `docs/rest-api.md`
- Modify: `server/.sqlx/*` (regenerate: `cargo sqlx prepare` against a migrated database)
- Test: `server/tests/mcp_tasks.rs`, `server/tests/rest_reads.rs`

**Interfaces:**

- Consumes: Task 1's column.
- Produces: `number` field in every MCP/REST task JSON; `ListTasks.number`.

- [ ] **Step 1: Write the failing tests:** `list_tasks_finds_a_task_by_number` (project P, `number: 2` → exactly that task); `list_tasks_number_needs_a_project` (error text contains `project_id`); `task_results_carry_number` (get_task and list_tasks); `create_task_answers_with_number`; REST `GET /tasks?project_id=…&number=2` returns it.
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement.** `list_tasks` description gains one sentence: "To find "#3" in a project, pass project_id and number: 3." The `number` doc comment: "Only the task with this number in the project (the #12 people use); needs project_id."
- [ ] **Step 4: Regenerate `.sqlx`, run the MCP/REST tests plus `rest_openapi`, expect PASS.**
- [ ] **Step 5: Commit** `feat(mcp): task numbers in results, find a task by number`.

### Task 4: Clients carry the number

**Files:**

- Modify: `src/domain/types.ts` (`Task.number?: number | null`)
- Modify: `src/storage/sql/tasks.ts` (`mapTask` reads `number`; `saveTask` sets `number` to null when `projectId` changes)
- Modify: `src/storage/memoryAdapter.ts` (carry `number`; clear on project change)
- Test: `src/storage/sql/tasks.test.ts`, `src/storage/repository.contract.ts`

**Interfaces:**

- Consumes: Task 1's local column.
- Produces: `Task.number` for Task 5.

- [ ] **Step 1: Failing tests:** `maps the server-assigned number` (row with `number = 12` → `task.number === 12`); `a new task has no number`; contract `moving a task to another project clears its number` (also for a moved subtask via `updateTasks`).
- [ ] **Step 2: Run** `pnpm vitest run src/storage` → FAIL.
- [ ] **Step 3: Implement.** In `saveTask`, when `t.projectId !== baseline.projectId` and `baseline.number != null`, add `number = null` to the same `SetClause`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(storage): read task numbers, clear on a project move`.

### Task 5: The #12 on to-do cards

**Files:**

- Modify: `src/components/TaskCard.vue` (to-do only: the label at the top-left of the card, above the star lane)
- Create: `src/components/task/TaskNumber.vue` (the label)
- Modify: `src/i18n/index.ts` (`task.number`: en "Task {n}", de "Aufgabe {n}")
- Test: `src/components/task/TaskNumber.test.ts`, `src/components/TaskCard.test.ts`

**Interfaces:**

- Consumes: `Task.number` (Task 4).

- [ ] **Step 1: Failing tests:** TaskCard shows `#12` for `todo({ number: 12 })`; nothing for `todo({ number: null })` or no field; nothing for a timed task with a number; the label's accessible text is "Task 12".
- [ ] **Step 2: Run** `pnpm vitest run src/components/TaskCard.test.ts src/components/task` → FAIL.
- [ ] **Step 3: Implement.** `TaskNumber.vue` renders `<span class="task-number"><span aria-hidden="true">#{{ n }}</span><span class="sr-only">{{ $t('task.number', { n }) }}</span></span>` (use the app's existing visually-hidden class). Positioned absolutely in the card's top-left over the lane, small (about 0.65rem), `var(--text-muted)`, `pointer-events: none`, takes no layout space; the title never moves.
- [ ] **Step 4: Run tests, then** `pnpm exec vite` + `pnpm audit:phone --states --width 390 --width 360 --width 320 --shots <scratch>`; look at a to-do list screenshot with numbers. Expected: PASS, label legible, nothing overlaps the star.
- [ ] **Step 5: Commit** `feat(tasks): show the task number on to-do cards`.

### Task 6: Finish

**Files:**

- Modify: `CHANGELOG.md` ("Unreleased": "To-dos show a short number like #12 in their project, so you and your AI agents can refer to them.")
- Test: full suites.

- [ ] **Step 1:** `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm format:check`; `cargo fmt --check` and `cargo clippy -- -D warnings` in `server/` and `src-tauri/`; the server/desktop tests touched above. Full cargo suites run on the CI runner.
- [ ] **Step 2:** Commit, push the branch, open a draft PR "Short task numbers per project (#179)" that closes #179. Do not merge.
