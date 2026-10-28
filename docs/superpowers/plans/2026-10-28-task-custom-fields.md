# Task Custom Fields Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A workspace defines task fields (Text, Multi-line text, Selection); every task in it shows and edits their values in the task details' Fields section, synced like every other row.

**Architecture:** Two new synced tables, `task_fields` (definitions, config as JSON) and `task_field_values` (one row per task and field, derived id `task:field`, value as JSON). They are threaded through every hand-kept table list (desktop, web sync, server) the way `tags`/`task_tags` are. A Pinia store holds the definitions; a composable loads one task's values. UI: a "Task fields" card on the workspace edit page, and custom fields in `TaskFieldsSection.vue`.

**Tech Stack:** Vue 3.5, Pinia, vue-i18n, zod 4, SQLite (Tauri desktop via `sql_bridge`, web via SQLite-WASM/PowerSync), Rust server on Postgres, PowerSync.

**Spec:** `docs/superpowers/specs/2026-10-28-task-custom-fields-design.md`

## Global Constraints

- No new npm or cargo dependency. zod validates stored JSON.
- Field types v1: exactly `'text' | 'textarea' | 'select'`. UI names: "Text" / "Text", "Multi-line text" / "Mehrzeiliger Text", "Selection" / "Auswahl". Never show the code.
- UI name of the feature: "Task fields" / "Aufgabenfelder". Never "template" / "Vorlage".
- No required fields, placeholders, help text, defaults. Type is fixed after creation. Selection is single choice.
- Selection values store the option id. Values are keyed by field id.
- Removing a field or option never deletes values. Removing a field is a soft delete.
- Empty value = row deleted (a DELETE, like `task_tags`) or never written; never an empty string stored. Setting again after clearing writes the same derived id. (Ruling in Task 5: the server never clears a stored `deleted_at`.)
- Every user-facing word in English and German in `src/i18n/index.ts` (skill: `.claude/skills/translate-on-sight/`).
- `.vue` block caps (non-blank lines): template 150, script 200, style 150. Split into child components/composables from the first commit.
- Log via `createLogger('<area>')`, never `console.*`.
- Applied migrations never change. New: desktop `src-tauri/migrations/0009_task_fields.sql`, server `server/migrations/0016_task_fields.sql`.
- Sync protocol bumps 6 → 7 in `server/src/routes/upload.rs`, `src-tauri/src/sync/http.rs`, `src/sync/api.ts`.
- Before done: `pnpm test`, `pnpm lint`, `pnpm build`, `cargo test --manifest-path src-tauri/Cargo.toml`, `cargo test --manifest-path server/Cargo.toml` (needs the compose Postgres and `DATABASE_URL`, see `server/README.md`), `pnpm audit:phone --states --width 390 --width 360 --width 320`.
- Commits: conventional (`feat:`, `test:` …), ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No `Claude-Session:` line.

## Review Focus

1. **Clear → set again on the same field** must leave exactly one row with the derived id. Pinned in Task 4's contract test.
2. **A select whose stored option id was removed** shows no choice and does not crash or write anything until the user picks. Pinned in Task 7's render test.
3. **A value row whose JSON does not parse as a string** (newer app, broken) is skipped by the list, not thrown. Pinned in Task 4's SQL test.
4. **Two fields with the same `sort_order`** (two devices created one each) still move up/down predictably. Pinned in Task 4's `moveTaskField` test.
5. **A text value typed with only spaces** counts as empty (clears), and the toggle count ignores it. Pinned in Task 7.

---

### Task 1: Domain types and zod schemas

**Files:**

- Modify: `src/domain/types.ts` (after `NewTag`, ~line 255)
- Modify: `src/domain/schemas.ts` (after `newTagSchema`, ~line 181)
- Test: `src/domain/taskFieldSchemas.test.ts` (new)

**Interfaces:**

- Produces (types.ts):
  ```ts
  export const TASK_FIELD_TYPES = ['text', 'textarea', 'select'] as const
  export type TaskFieldType = (typeof TASK_FIELD_TYPES)[number]
  export interface TaskFieldOption {
    id: string
    label: string
  }
  export interface TaskFieldConfig {
    options: TaskFieldOption[]
  } // [] for text types
  export interface TaskField {
    id: string
    workspaceId: string
    label: string
    type: TaskFieldType
    config: TaskFieldConfig
    sortOrder: number
    createdAt: string
    updatedAt: string
    deletedAt: string | null
  }
  export interface NewTaskField {
    workspaceId: string
    label: string
    type: TaskFieldType
    config?: TaskFieldConfig
  }
  export interface TaskFieldValue {
    id: string
    taskId: string
    fieldId: string
    value: string
    updatedAt: string
  }
  ```
- Produces (schemas.ts): `taskFieldTypeSchema`, `taskFieldConfigSchema` (`{ options: [{id: non-empty, label: trimmed non-empty max 60}] }`, option ids unique, default `{ options: [] }`), `newTaskFieldSchema` (label trimmed, 1–60), `taskFieldValueSchema = z.string()` (v1 stored value), `parseTaskFieldConfig(json: string): TaskFieldConfig | null` and `parseTaskFieldValue(json: string): string | null` (both return null on bad JSON or schema failure, never throw).

- [ ] **Step 1: Write failing tests** — `taskFieldSchemas.test.ts`:
  - `newTaskFieldSchema` trims the label and rejects `'   '` and a label of 61 chars; rejects type `'number'`.
  - `taskFieldConfigSchema` rejects duplicate option ids and an option with label `''`.
  - `parseTaskFieldConfig('{"options":[{"id":"a","label":"A"}]}')` → `{ options: [{ id: 'a', label: 'A' }] }`; `parseTaskFieldConfig('not json')` → `null`; `parseTaskFieldConfig('{}')` → `{ options: [] }`.
  - `parseTaskFieldValue('"ABC-12"')` → `'ABC-12'`; `parseTaskFieldValue('42')` → `null`; `parseTaskFieldValue('{')` → `null`.
- [ ] **Step 2:** `pnpm vitest run src/domain/taskFieldSchemas.test.ts` → FAIL (exports missing).
- [ ] **Step 3:** Implement the types and schemas above.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(task-fields): types and schemas for task fields and their values`.

### Task 2: Desktop schema, migration and Rust table lists

**Files:**

- Modify: `src/storage/schema.sql` (after `task_tags`/its indexes)
- Create: `src-tauri/migrations/0009_task_fields.sql`
- Modify: `src-tauri/src/migrations.rs` (`MIGRATIONS`, version 9)
- Modify: `src-tauri/src/sync/schema.rs` (`SYNCED_TABLES`, 13 → 15)
- Modify: `src-tauri/src/sync/rejections.rs` (`FOREIGN_KEYS`, 13 → 15)
- Modify: `src-tauri/src/db/reset.rs` (`wipe_all_data` DELETE order, `rebuild_database` DROP list)
- Modify: `src-tauri/src/test_rows.rs` (defaults for the new tables)
- Modify: `src-tauri/src/sync/backfill.rs` test (`total == 15`)
- Test: existing `migrations.rs` agreement tests, `sync/schema.rs` tests, `db/tests/schema.rs`, `db/tests/reset.rs`

**Interfaces:**

- Produces: the DDL every later task relies on, exactly as in the spec's two tables:
  - `task_fields(id TEXT PK, workspace_id TEXT NOT NULL REFERENCES workspaces(id) DEFERRABLE INITIALLY DEFERRED, label TEXT NOT NULL, type TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, _extra TEXT)`
  - `task_field_values(id TEXT PK, task_id TEXT NOT NULL REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED, field_id TEXT NOT NULL REFERENCES task_fields(id) DEFERRABLE INITIALLY DEFERRED, value TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, _extra TEXT)`
  - `CREATE UNIQUE INDEX idx_task_field_values_pair ON task_field_values(task_id, field_id)`, `CREATE INDEX idx_task_field_values_task ON task_field_values(task_id)`, `CREATE INDEX idx_task_fields_workspace ON task_fields(workspace_id)`.
  - Order in every list: `task_fields` after `tags`/`task_tags`, `task_field_values` after `task_fields` (parents before children); wipe/drop lists in reverse.

- [ ] **Step 1:** Add the DDL to `schema.sql` only, then run `cargo test --manifest-path src-tauri/Cargo.toml` → FAIL in `the_migrations_and_schema_sql_build_the_same_tables` and `schema_lists_exactly_the_synced_tables`.
- [ ] **Step 2:** Add migration `0009_task_fields.sql` (same DDL) and its `MIGRATIONS` entry; add both tables to `SYNCED_TABLES`, `FOREIGN_KEYS` (`task_fields.workspace_id → workspaces`; `task_field_values.task_id → tasks`, `task_field_values.field_id → task_fields`), the reset lists, `test_rows.rs`, the backfill count.
- [ ] **Step 3:** `cargo test --manifest-path src-tauri/Cargo.toml` → PASS.
- [ ] **Step 4:** Commit `feat(task-fields): desktop tables and migration 0009`.

### Task 3: Web sync plumbing, backups, fingerprint, rejections

**Files:**

- Modify: `src/sync/tables.ts` (`SYNCED_TABLES`, `FOREIGN_KEYS`)
- Modify: `src/sync/wipe.ts`
- Modify: `src/sync/__fixtures__/raw-tables.json` (two entries matching the Rust raw tables built from `schema.sql`)
- Modify: `src/sync/backfill.test.ts` (seed a row per new table)
- Modify: `src/storage/sql/dataFingerprint.ts` (`STAMPED_TABLES`: both tables have `updated_at`)
- Modify: `src/storage/sql/tableDump.ts` (`DUMP_TABLES`, parents first)
- Modify: `src/utils/describeRejection.ts` (`task_fields` named by `label`; `task_field_values` described as "<field label> on <task title>", with lookups passed in like `tagName`) and `src/components/SyncRejections.vue` if it needs the new lookup
- Modify: `src/sync/api.ts` (`PROTOCOL = 7`), `src-tauri/src/sync/http.rs` (`PROTOCOL: u32 = 7`)
- Modify: `src/i18n/index.ts` (any new `sync.rejections.*` words, EN + DE)
- Test: `src/sync/schema.test.ts`, `src/sync/backfill.test.ts`, `src/storage/sql/dataFingerprint.test.ts`, `tableDump.test.ts`, `describeRejection` test (add one case per new table)

**Interfaces:**

- Consumes: Task 2's DDL.
- Produces: `SyncedTable` includes `'task_fields' | 'task_field_values'`.

- [ ] **Step 1:** Add both names to `SYNCED_TABLES` in `tables.ts`; run `pnpm vitest run src/sync src/storage/sql/dataFingerprint.test.ts src/storage/sql/tableDump.test.ts` → FAIL (fixture, fingerprint coverage, backfill).
- [ ] **Step 2:** Write the `describeRejection` test cases (a rejected `task_fields` row reads its label; a `task_field_values` row reads field label and task title) → FAIL.
- [ ] **Step 3:** Update every file above until those tests pass.
- [ ] **Step 4:** `pnpm vitest run src/sync src/storage src/utils` → PASS; `cargo test --manifest-path src-tauri/Cargo.toml` → PASS (protocol constant).
- [ ] **Step 5:** Commit `feat(task-fields): sync the new tables on the web and in backups; protocol 7`.

### Task 4: Repository — SQL module, memory adapter, contract, search, task delete

**Files:**

- Modify: `src/storage/Repository.ts` (new section "task fields")
- Create: `src/storage/sql/taskFields.ts`
- Modify: `src/storage/sql/sqlAdapter.ts` (wire the methods)
- Modify: `src/storage/sql/tasks.ts` (hard delete also `DELETE FROM task_field_values WHERE task_id = ?`)
- Modify: `src/storage/sql/search.ts` (task match also `EXISTS` on values)
- Modify: `src/storage/memoryAdapter.ts` (same behaviour in memory)
- Modify: `src/storage/repository.contract.ts` (new `describe('task fields')`)
- Test: `src/storage/sql/taskFields.test.ts` (SQL-only cases), the contract suite (runs against both adapters)

**Interfaces:**

- Consumes: Task 1 types and `parseTaskFieldConfig`, `parseTaskFieldValue`, `newTaskFieldSchema`, `taskFieldConfigSchema`; `pairId` from `src/storage/sql/common.ts`; `SetClause` for baseline diffs.
- Produces (Repository):

  ```ts
  listAllTaskFields(): Promise<TaskField[]>           // non-deleted, ORDER BY workspace_id, sort_order, created_at
  createTaskField(input: NewTaskField): Promise<TaskField> // sort_order = max in workspace + 1
  updateTaskField(field: TaskField, baseline: TaskField): Promise<TaskField> // diffs label, config; same baseline contract as updateTag
  moveTaskField(id: string, direction: 'up' | 'down'): Promise<void> // one transaction: renumber the workspace's fields 0..n-1 in current order, then swap with the neighbour; no-op at either end
  deleteTaskField(id: string): Promise<void>          // soft delete; values untouched
  listTaskFieldValues(taskId: string): Promise<TaskFieldValue[]> // non-deleted rows whose value parses; rows that do not parse are skipped
  setTaskFieldValue(taskId: string, fieldId: string, value: string | null): Promise<void>
  ```

  `setTaskFieldValue`: `value.trim() === ''` or `null` → set `deleted_at` (no row → nothing). Otherwise upsert by id `pairId(taskId, fieldId)`: `INSERT … ON CONFLICT(id) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, deleted_at=NULL`. Value stored as `JSON.stringify(value)` (untrimmed text kept as typed except the empty check). Unchanged value → no write.

- [ ] **Step 1: Contract tests** (in `repository.contract.ts`, both adapters):
  - `createTaskField` twice in one workspace → `sortOrder` 0 and 1; label trimmed; `config` `{ options: [] }` for text.
  - `updateTaskField` renames and changes options; a field deleted meanwhile throws `not found`.
  - `deleteTaskField` → gone from `listAllTaskFields`; its values still returned by `listTaskFieldValues` (hidden later by the UI, not by storage).
  - `moveTaskField(second, 'up')` → order swapped; `moveTaskField(first, 'up')` → unchanged.
  - **Review Focus 4:** two fields forced to the same `sort_order` (via `updateTaskField` baseline trick or direct insert in the SQL test) → `moveTaskField(b, 'up')` puts `b` first.
  - **Review Focus 1:** `set 'A'` → `set null` → `set 'B'` → `listTaskFieldValues` returns exactly one value `'B'` with id `${taskId}:${fieldId}`.
  - **Review Focus 5:** `set '   '` on a field with a value → value gone.
  - Deleting a task permanently removes its value rows.
- [ ] **Step 2: SQL-only tests** (`taskFields.test.ts`): **Review Focus 3** — a row inserted with `value = '42'` is not returned and does not throw; `search(ctx, 'abc-12')` finds a task whose text field value is `'ABC-12'`, and does not find it once the value is cleared; a select value (option id) is not searched.
- [ ] **Step 3:** Run `pnpm vitest run src/storage` → FAIL.
- [ ] **Step 4:** Implement `taskFields.ts`, the adapter wiring, the memory adapter, the task-delete line, and the search clause (`OR EXISTS (SELECT 1 FROM task_field_values v JOIN task_fields f ON f.id = v.field_id WHERE v.task_id = t.id AND v.deleted_at IS NULL AND f.type IN ('text','textarea') AND LOWER(v.value) LIKE ?1)`).
- [ ] **Step 5:** `pnpm vitest run src/storage` → PASS.
- [ ] **Step 6:** Commit `feat(task-fields): storage for task fields and their values`.

### Task 5: Server — migration, table lists, protocol, sync config, docs

**Files:**

- Create: `server/migrations/0016_task_fields.sql` (both tables with `user_id TEXT NOT NULL`, `server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`, BIGINT for INTEGER, no REFERENCES, `CREATE INDEX … (user_id)`, the unique `(user_id, task_id, field_id)` index like `task_tags`, `ALTER PUBLICATION powersync ADD TABLE task_fields, task_field_values;`)
- Modify: `server/src/schema.rs` (`SYNCED_TABLES` 13 → 15, the "thirteen" comments)
- Modify: `server/src/apply/parents.rs` (`FOREIGN_KEYS` + its test list)
- Modify: `server/src/apply/cascade.rs` (`DELETED_TASK_CHILDREN` gains `task_field_values`; `parents()` lists both new tables' parents)
- Modify: `server/src/capabilities/scope.rs` (`task_field_values` scoped through `task_id` like `task_tags`; `task_fields` falls to the default like `tags`)
- Modify: `server/src/capabilities/enforce.rs` (`LIMITED_TABLES` gains `task_field_values`, like `task_tags`)
- Modify: `server/src/routes/upload.rs` (`PROTOCOL_VERSION = "7"`)
- Modify: `docker/powersync/sync-config.yaml` (two `SELECT * FROM … WHERE user_id = auth.user_id()` lines; the count comment)
- Modify: `server/tests/schema_consistency.rs` (`EXPECTED_PROTOCOL = "7"`, new `EXPECTED_COLUMN_FINGERPRINT`, "thirteen")
- Modify: `server/tests/common/upload.rs` (fixture parents for the new tables)
- Modify: `server/src/routes/status.rs` ("thirteen" comments)
- Modify: `docs/sync.md` (":78 thirteen synced tables" → fifteen, the table list, protocol 7)

**Interfaces:**

- Consumes: Task 2's columns (the consistency test compares Postgres columns with `schema.sql`).

- [ ] **Step 1:** Start the compose Postgres per `server/README.md`; run `cargo test --manifest-path server/Cargo.toml --test schema_consistency` with only the migration added → FAIL (lists and fingerprint).
- [ ] **Step 2:** Update every file above. Compute the new fingerprint by running the test and taking the value it reports.
- [ ] **Step 3:** Add one upload test in `server/tests/upload.rs` style: a `task_field_values` row whose task is missing is refused with "its parent is missing"; one with its task present is applied.
- [ ] **Step 4:** `cargo test --manifest-path server/Cargo.toml` → PASS.
- [ ] **Step 5:** Commit `feat(task-fields): the server syncs task fields and their values; protocol 7`.

### Task 6: Store, reload on sync, values composable

**Files:**

- Create: `src/stores/taskFields.ts`
- Modify: `src/stores/reloadSynced.ts`
- Create: `src/composables/useTaskFieldValues.ts`
- Test: `src/stores/taskFields.test.ts`, `src/composables/useTaskFieldValues.test.ts`

**Interfaces:**

- Consumes: Task 4 repository methods.
- Produces:

  ```ts
  useTaskFieldsStore(): {
    allItems: Ref<TaskField[]>; lookup: Ref<Map<string, TaskField>>
    forWorkspace(workspaceId: string): TaskField[]   // ordered by sortOrder
    loadAll(): Promise<void>
    create(input: NewTaskField): Promise<TaskField>
    update(field: TaskField, baseline: TaskField): Promise<TaskField>
    move(id: string, direction: 'up' | 'down'): Promise<void>
    remove(id: string): Promise<void>
  }  // every mutation reloads allItems; errors rethrown for the caller to toast
  useTaskFieldValues(taskId: () => string): {
    values: Ref<Map<string, string>>    // fieldId -> value
    set(fieldId: string, value: string | null): Promise<void> // writes, then reloads
    reload(): Promise<void>
  }  // loads on taskId change (immediate) and on sync.revision
  ```

- [ ] **Step 1: Tests** (memory adapter): store `create` then `forWorkspace` returns it; `move` reorders; `remove` drops it; `reloadSynced` calls `loadAll` (spy). Composable: loads values for the task; changing `taskId` reloads; bumping `sync.revision` reloads; `set(f, null)` removes the entry.
- [ ] **Step 2:** `pnpm vitest run src/stores/taskFields.test.ts src/composables/useTaskFieldValues.test.ts` → FAIL.
- [ ] **Step 3:** Implement, modelled on `src/stores/tags.ts` and TaskDetails' `loadHistory` + `sync.revision` watch.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(task-fields): store and per-task values composable`.

### Task 7: Task details — custom fields in the Fields section

**Files:**

- Create: `src/components/task/TaskCustomFields.vue` (list for one task)
- Create: `src/components/task/TaskCustomField.vue` (one field: input / textarea / select by type)
- Modify: `src/components/task/TaskFieldsSection.vue` (renders `TaskCustomFields` below `TaskRateField`; toggle label with count)
- Modify: `src/i18n/index.ts` (EN + DE)
- Test: `src/components/task/TaskCustomField.test.ts`, `src/components/task/TaskFieldsSection.test.ts`

**Interfaces:**

- Consumes: `useTaskFieldsStore().forWorkspace`, `useTaskFieldValues`; the task's workspace via `projects.lookup.get(task.projectId)?.workspaceId`.
- Produces: `TaskCustomField` props `{ field: TaskField; value: string | null }`, emits `save: [value: string | null]`. `TaskCustomFields` props `{ task: Task }`, emits `count: [n: number]` (or exposes the count through the composable; implementer's choice), shows a toast on a failed save (`taskInfo.fieldFailed`, `{ message }`) and reverts the draft.
- i18n keys (both languages): `taskInfo.fieldsCount` = "Fields · {n}" / "Felder · {n}"; `taskInfo.fieldsSetUp` = "Set up task fields" / "Aufgabenfelder einrichten" (link to `/workspace/:id/edit`); `taskInfo.fieldFailed` = "Could not save the field: {message}" / "Das Feld konnte nicht gespeichert werden: {message}"; `taskInfo.fieldNoChoice` = "No choice" / "Keine Auswahl" (the select's empty option).

- [ ] **Step 1: Tests:**
  - Text: renders `<input>` with the value; blur with a new value emits `save('new')`; Enter blurs; blur with `'  '` emits `save(null)` (**Review Focus 5**); unchanged blur emits nothing.
  - Multi-line: renders `<textarea>`; saves on blur only (Enter adds a line).
  - Selection: options in config order plus a "No choice" option; change emits the option id; choosing "No choice" emits `null`. **Review Focus 2:** value `'gone'` not in options → select shows "No choice", nothing emitted on mount.
  - Section: toggle reads "Fields" with no values and "Fields · 2" with two non-empty values; closed by default; a workspace with no fields shows the rate and the "Set up task fields" link, no other text.
- [ ] **Step 2:** `pnpm vitest run src/components/task` → FAIL.
- [ ] **Step 3:** Implement; native elements with the app's existing input styles (see `TaskRateField.vue`), label = `field.label` bound with `<label>`.
- [ ] **Step 4:** Same command → PASS; `pnpm vitest run src/components/TaskDetails.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(task-fields): edit a task's custom fields in its details`.

### Task 8: Workspace edit page — the "Task fields" card

**Files:**

- Create: `src/components/workspace/WorkspaceFieldsCard.vue` (title, intro line, list, add form)
- Create: `src/components/workspace/WorkspaceFieldRow.vue` (label edit, type name, up/down, delete with ConfirmDialog; hosts the options editor for selection)
- Create: `src/components/workspace/FieldOptionsEditor.vue` (option rows: rename, remove; add option)
- Create: `src/components/workspace/WorkspaceFieldAddForm.vue` (label + type select + add)
- Modify: `src/pages/workspace/[id]/edit.vue` (card between the form card and `DangerZone`)
- Modify: `src/i18n/index.ts` (EN + DE)
- Modify: `scripts/responsive/states.mjs` if the confirm dialog or options editor needs a state to be reachable
- Test: one `*.test.ts` per new component

**Interfaces:**

- Consumes: `useTaskFieldsStore` (Task 6); `ConfirmDialog`; option ids from `crypto.randomUUID()`.
- i18n keys (both languages, under `taskFields`): `title` "Task fields" / "Aufgabenfelder"; `intro` "Fields every task in this workspace shows in its details." / "Felder, die jede Aufgabe in diesem Workspace in ihren Details zeigt."; `type.text` "Text" / "Text"; `type.textarea` "Multi-line text" / "Mehrzeiliger Text"; `type.select` "Selection" / "Auswahl"; `add` "Add field" / "Feld hinzufügen"; `labelRequired`; `moveUp` / `moveDown` (aria-labels); `delete`; `deleteTitle` "Delete “{name}”?" / "„{name}“ löschen?"; `deleteDesc` "Its values are no longer shown on tasks." / "Seine Werte werden bei Aufgaben nicht mehr angezeigt."; `addOption` "Add option" / "Option hinzufügen"; `optionLabel` (aria); `removeOption` (aria); `saveFailed` "Could not save: {message}" / "Konnte nicht gespeichert werden: {message}".

- [ ] **Step 1: Tests:**
  - Add form: empty label shows `labelRequired` and creates nothing; label + "Selection" creates a select field with no options.
  - Row: renaming on blur calls `update` with the trimmed label; empty label reverts; up/down call `move`; the first row's up and last row's down are disabled; delete opens the confirm with `deleteDesc`, confirm calls `remove`, cancel does not.
  - Options editor: add option appends `{ id, label }` and saves; rename saves; remove saves without that option; an empty option label is not saved.
  - Card: lists fields in order with their translated type names (never `textarea`).
- [ ] **Step 2:** `pnpm vitest run src/components/workspace` → FAIL.
- [ ] **Step 3:** Implement. Each change saves on its own (blur/Enter/change); failures toast `taskFields.saveFailed`.
- [ ] **Step 4:** Same command → PASS; `pnpm lint` → no new warnings (caps).
- [ ] **Step 5:** Commit `feat(task-fields): define a workspace's task fields on its edit page`.

### Task 9: Change history shows value changes

**Files:**

- Create: `src/utils/fieldValueHistory.ts`
- Modify: `src/components/ChangeHistory.vue` (new optional prop, merged like `links`)
- Modify: `src/components/TaskDetails.vue` (passes the value rows)
- Test: `src/utils/fieldValueHistory.test.ts`, one case in `src/components/ChangeHistory.test.ts`

**Interfaces:**

- Consumes: `ChangeRecord` (`src/sync/api.ts`); Task 6's values composable for the task's value row ids (`pairId(taskId, fieldId)` for every field of the workspace, including removed ones the history should still name — use all fields in `lookup` for that workspace plus any value rows).
- Produces:

  ```ts
  fieldValueRecords(records: ChangeRecord[], name: string, show: (json: unknown) => string): ChangeRecord[]
  // each record whose `changed` has `value` or `deleted_at` becomes one change { [name]: show(value) } with previous likewise; a clear reads as the empty word
  ```

  `ChangeHistory` prop: `fieldValues?: { rowId: string; name: string; show: (value: unknown) => string }[]`. The line's field name is `name` as given (not looked up in i18n). `show` turns a select's option id into its label (the id if the option is gone).

- [ ] **Step 1: Tests:** `fieldValueRecords` turns a value change `"A"` → `"B"` into one record `{ Ticket: 'B' }` with previous `{ Ticket: 'A' }`; a clear (`deleted_at` set) shows the empty word; a select id maps to its label; an unknown id shows the id. ChangeHistory test: with a `fieldValues` entry, a value record appears among the task's rows, newest first.
- [ ] **Step 2:** `pnpm vitest run src/utils/fieldValueHistory.test.ts src/components/ChangeHistory.test.ts` → FAIL.
- [ ] **Step 3:** Implement; keep `ChangeHistory.vue`'s script under 200 non-blank lines (move code to the util if needed).
- [ ] **Step 4:** Same command → PASS; `pnpm vitest run src/components/TaskDetails.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(task-fields): value changes in the task's change history`.

### Task 10: Demo data, changelog, phone audit, full checks

**Files:**

- Modify: `src/dev/demoData.ts`, `src/dev/demoSeed.ts` (one workspace gets "Ticket" (text), "Notes for the client" (textarea), "Priority" (select: Low / Normal / High); three tasks get values)
- Modify: `CHANGELOG.md` (under "## Unreleased": "Workspaces can now have task fields — text, multi-line text or a selection — that every task in them shows and edits in its details, under Fields. Search also finds a task by what you typed into its fields.")
- Modify: `scripts/responsive/states.mjs` (a state that opens the task drawer's Fields section, if not reachable otherwise)
- Test: existing demo seed tests

- [ ] **Step 1:** Add the demo data; `pnpm vitest run src/dev` → PASS.
- [ ] **Step 2:** `pnpm test`, `pnpm lint`, `pnpm build`, both `cargo test`s → all PASS.
- [ ] **Step 3:** Start `pnpm exec vite`; `pnpm audit:phone --states --width 390 --width 360 --width 320 --shots <scratchpad>` → "Everything fits". Look at the workspace edit page and the open Fields section at 320 px.
- [ ] **Step 4:** Commit `feat(task-fields): demo data and changelog`.
- [ ] **Step 5:** Outside this repo: update the private feature list per the `app-feature-list` skill (its own repo and commit; never mentioned in this repo).
