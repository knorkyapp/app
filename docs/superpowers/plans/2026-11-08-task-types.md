# Task Types Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tasks get a `task_type` (`timed` or `todo`). Projects get a
default type for new tasks. A `todo` task can never hold time: the app
hides its time controls, and every write path refuses time on it.

**Architecture:** One frontend module (`src/domain/taskTypes.ts`) and
one Rust module (`server/src/task_types.rs`) say which types track time.
Every gate asks them and never compares strings itself. The type is
stored as a column on `tasks`, and the project default as a column on
`projects`, on the server, the desktop and the web. Guards sit at three
layers: the UI hides the controls, the client storage layer throws, and
the server's `apply_op` refuses the write.

**Tech Stack:** Vue 3, Pinia, Vitest, Zod; Tauri with SQLite migrations;
a Rust Axum server with sqlx (`query!` macros, `.sqlx/` offline cache)
and Postgres; PowerSync.

**Spec:** `docs/superpowers/specs/2026-11-08-task-types-design.md`

## Global Constraints

- The column names are exactly `tasks.task_type` and
  `projects.default_task_type`: text, not null, default `'timed'`.
- In the frontend they are `Task.taskType` and `Project.defaultTaskType`.
- The values are exactly `timed` and `todo`. A value the code doesn't
  know counts as **not tracking time**.
- The type is fixed after creation. Nothing in the UI changes it, the
  client storage layer never writes it on update, and the server refuses
  any change to it.
- Agent work (`agent_work`) is not time for this feature. Never block it
  and never hide it.
- All user-facing text goes through `src/i18n/index.ts`, in English and
  German (the `de` object is typed `typeof en`).
- Never write the app's name or slug literally (`APP_NAME`, `APP_SLUG`,
  `settingKey()`).
- Log through `createLogger`, never `console.*`.
- `.vue` blocks: template ≤150, script ≤200, style ≤150 lines. Split a
  component before it passes a limit.
- Applied migrations never change. Every schema change is a new file.
- Every input gets a specific `name` attribute and a deliberate
  `autocomplete`.
- A task is done only when these pass:
  - `pnpm test`, `pnpm lint`, `pnpm format:check` and `pnpm build`;
  - for `src-tauri/`: `cargo test`, `cargo fmt --check` and
    `cargo clippy -- -D warnings`;
  - for `server/`: the same three, plus
    `cargo sqlx prepare --check -- --all-targets`.
- Rust builds stay on drive P:. Check free space first.
- The server tests need the compose Postgres (`docker compose up -d
postgres`, then `DATABASE_URL=… cargo test`; see `server/README.md`).
- Commit after each task, on the branch `feat/task-types`.

## Review Focus

1. **The project changes in the new-task dialog.** The type control
   resets to the new project's default. A type the user flipped earlier
   does not stick, because it belonged to the other project. → Task 6
   test `resets the type when the project changes`.
2. **A group whose head is a to-do but has timed children** still gets a
   group play button, and the button starts only the timed children. A
   group of only to-dos gets no button. → Task 7 tests.
3. **A task type the app doesn't know**, synced from a newer app, shows
   no play button, and the storage layer refuses time on it. → Task 1
   `tracksTime('later-kind') === false`, and Task 3 contract test with an
   unknown type.
4. **A stop on a running entry** must go through, even on a to-do task
   (an entry left behind by an old app). Moving an entry onto a to-do
   must be refused. → Task 4 tests `stop_on_todo_entry_applies` and
   `move_onto_todo_rejected`.
5. **A done to-do on the Done list** must show no play button. The
   "reopen and start?" dialog must never open for it. → Task 8 test
   `done todo card has no play`.

---

### Task 1: The task-type module and domain types

**Files:**

- Create: `src/domain/taskTypes.ts`, `src/domain/taskTypes.test.ts`
- Modify: `src/domain/types.ts:70-104, 236-249` (`Project`, `Task`,
  `NewProject`, `NewTask`); `src/domain/schemas.ts:56-70`

**Interfaces:**

- Produces:
  - `type TaskType = 'timed' | 'todo'`
  - `const TASK_TYPES: readonly TaskType[]` (the order the UI lists them)
  - `const DEFAULT_TASK_TYPE: TaskType = 'timed'`
  - `function tracksTime(taskType: string): boolean`
  - `function isTaskType(value: unknown): value is TaskType`
  - `Task.taskType: string`
  - `Project.defaultTaskType: string`
  - `NewTask.taskType?: TaskType`
  - `NewProject.defaultTaskType?: TaskType`
  - Zod: `newTaskSchema.taskType` and `newProjectSchema.defaultTaskType`
    are `z.enum(['timed','todo']).optional()`. The task one stays
    optional, so storage can fall back to the project's default.

- [ ] **Step 1: Write the failing test** `taskTypes.test.ts`:
  - `tracksTime('timed') === true`
  - `tracksTime('todo') === false`
  - `tracksTime('later-kind') === false`
  - `isTaskType('todo') === true`
  - `isTaskType('x') === false`
  - `TASK_TYPES` equals `['timed','todo']`
- [ ] **Step 2: Run it.** `pnpm vitest run src/domain/taskTypes.test.ts`.
      Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the module as one table,
      `{ timed: { tracksTime: true }, todo: { tracksTime: false } }`, and
      derive the functions from it. Add the fields to `types.ts` and
      `schemas.ts`.
- [ ] **Step 4: Run it again, then `pnpm exec vue-tsc --noEmit`.** The
      test passes. The type errors that remain are only the missing fields
      in mappers, the memory adapter and fixtures (Task 3 fixes those). For
      now, add `taskType: 'timed'` and `defaultTaskType: 'timed'` to the
      test fixture builders (`src/storage/sql/testing/fixtures.ts` and the
      per-test factories that `vue-tsc` names), so the whole suite builds.
- [ ] **Step 5: `pnpm test` passes. Commit**
      `feat: task types, timed and to-do (domain)`.

### Task 2: Schema, migrations and the protocol bump

**Files:**

- Create: `server/migrations/0022_task_types.sql`,
  `src-tauri/migrations/0013_task_types.sql`
- Modify:
  - `src-tauri/src/migrations.rs` (`MIGRATIONS`, after the 0012 entry
    at 162-168);
  - `src/storage/schema.sql` (put the new columns **after** `_extra` in
    `projects` and `tasks`);
  - `src-tauri/src/sync/schema.rs:220-223` (`ADDED_AFTER_EXTRA`: add
    `projects.default_task_type` and `tasks.task_type`);
  - `server/src/routes/upload.rs:30`, `src-tauri/src/sync/http.rs:32` and
    `src/sync/api.ts:17` (protocol `9` → `10`);
  - `server/tests/schema_consistency.rs:236-237` (`EXPECTED_PROTOCOL`,
    `EXPECTED_COLUMN_FINGERPRINT`);
  - `src/sync/__fixtures__/raw-tables.json`.

**Interfaces:**

- Produces: the columns `tasks.task_type` and
  `projects.default_task_type`, `TEXT NOT NULL DEFAULT 'timed'`, on all
  three databases.

- [ ] **Step 1: Write the server migration.** Two
      `ALTER TABLE … ADD COLUMN … TEXT NOT NULL DEFAULT 'timed'`. Copy the
      shape of `0019_in_daily_total.sql`.
- [ ] **Step 2: Write the desktop migration.** Copy
      `0012_in_daily_total.sql`. Add the column, then move a value an older
      build parked in `_extra`:
      `coalesce(json_extract(_extra,'$.task_type'),'timed')`, then remove
      the key with `json_remove`, `nullif(…,'{}')`, `WHERE json_valid(_extra)`.
      Do it for both tables. Register it in `MIGRATIONS`.
- [ ] **Step 3: Write the failing desktop test** in `migrations.rs`, next
      to the `in_daily_total` test at 897-923: `task_type_moves_out_of_extra`.
      A task row with `_extra = '{"task_type":"todo","x":1}'` ends with
      `task_type = 'todo'` and `_extra = '{"x":1}'`. A row without the key
      ends `timed`. Do the same for `projects.default_task_type`.
- [ ] **Step 4: Update `schema.sql` and `ADDED_AFTER_EXTRA`, then bump
      the protocol on all three sides.**
- [ ] **Step 5: Run the desktop checks:**
      `cargo test --manifest-path src-tauri/Cargo.toml`, then `cargo fmt
--check` and `cargo clippy -- -D warnings` there. The migration
      fingerprint test and the schema-equality test (762-777) must pass.
- [ ] **Step 6: Run the server schema test and update the pins.** Start
      the compose Postgres and run `cargo test --test schema_consistency` in
      `server/`. It fails and prints the new fingerprint. Copy that into
      `EXPECTED_COLUMN_FINGERPRINT`, set `EXPECTED_PROTOCOL` to 10, and run it
      again: PASS.
- [ ] **Step 7: Regenerate the raw-tables fixture** the way its test
      says when it fails (`pnpm vitest run src/sync`). Then `pnpm test`.
- [ ] **Step 8: Commit** `feat: task_type and default_task_type columns,
protocol 10`.

### Task 3: Client storage — read, write, resolve, guard

**Files:**

- Modify:
  - `src/storage/sql/tasks.ts:21-39` (`mapTask`), `:139-174`
    (`insertTask`) and `:190-202` (`saveTask` diff);
  - `src/storage/sql/projects.ts:10-17` (`mapProject`), `:63` and `:88`
    (both INSERTs), and `:121-125` (`updateProject` diff);
  - `src/storage/sql/entries.ts:59-98` and `:246-276`;
  - `src/storage/memoryAdapter.ts:78-88`, `128-134`, `764-781`,
    `873-910`, `1062`, `1084` and `1190`;
  - `src/storage/repository.contract.ts` (new cases in the "projects &
    tasks", "timer & entries", "updateEntry" and "createTask guards"
    suites).
- Create: `src/storage/taskTypeErrors.ts`

**Interfaces:**

- Consumes: `tracksTime` and `DEFAULT_TASK_TYPE` from Task 1.
- Produces:
  - `class TaskHoldsNoTimeError extends Error { readonly taskId: string }`,
    with `name = 'TaskHoldsNoTimeError'`.
  - `repo.createTask(input)`:
    - `input.taskType` given: it is stored as given.
    - Not given: the project's `defaultTaskType` is stored.
  - `repo.updateTask` never writes `task_type`.
  - `repo.createProject` / `updateProject` read and write
    `defaultTaskType`, defaulting to `'timed'`.
  - `repo.createEntry`, `repo.startTimer` and `repo.updateEntry` (when
    the update changes `taskId`) throw `TaskHoldsNoTimeError` when
    `!tracksTime(task.taskType)`.

- [ ] **Step 1: Write the failing contract tests:**
  - `createTask stores the given type`;
  - `createTask falls back to the project's default type` (a project
    with `defaultTaskType: 'todo'`; the task has no type; the stored type
    is `'todo'`);
  - `updateTask leaves the type alone` (an update carrying
    `taskType: 'todo'` on a timed task leaves it `'timed'`);
  - `project default type round-trips through create and update`;
  - `startTimer refuses a todo task` (`TaskHoldsNoTimeError`);
  - `createEntry refuses a todo task`;
  - `updateEntry refuses moving an entry onto a todo task`;
  - `updateEntry still edits an entry's times when the task tracks time`;
  - `an unknown task type refuses time` (insert a task with
    `taskType: 'later-kind'` through the raw fixture; `startTimer`
    throws).
- [ ] **Step 2: Run them.** `pnpm vitest run src/storage`. Expected: the
      new cases fail, on both adapters.
- [ ] **Step 3: Implement it in the SQL adapter.** In `insertTask`,
      resolve the type in the same SELECT that snapshots the project's rate.
      Add `task_type` to the explicit INSERT column list. Keep `task_type`
      out of `saveTask`'s diff. In `entries.ts`, read the task's
      `task_type` where `taskExists` is checked, and throw.
- [ ] **Step 4: Implement it the same way in the memory adapter**
      (`TASK_DIFF_FIELDS` must **not** list `taskType`;
      `PROJECT_DIFF_FIELDS` lists `defaultTaskType`).
- [ ] **Step 5: Run the checks.** `pnpm vitest run src/storage`, then
      `pnpm test`. Everything passes.
- [ ] **Step 6: Commit** `feat: storage stores task types and refuses
time on to-dos`.

### Task 4: Server — the apply rule

**Files:**

- Create: `server/src/task_types.rs` (registered in `server/src/lib.rs`
  or `main.rs`, wherever the other modules are);
  `server/src/apply/task_types.rs`
- Modify: `server/src/apply/mod.rs` (call the rule in `run()` after
  `parents::missing_parent`, before `enforce::plan_refusal`; the module
  list)
- Test: `server/tests/` (the file that tests `apply_op` refusals; put the
  new cases next to the missing-parent ones)

**Interfaces:**

- Produces:
  - `pub fn tracks_time(task_type: &str) -> bool` in `crate::task_types`.
    It is true only for `"timed"`.
  - `pub const KNOWN: [&str; 2] = ["timed", "todo"]`.
  - `pub const HOLDS_NO_TIME: &str = "the task is a to-do and holds no time"`.
  - `pub const TYPE_FIXED: &str = "a task's type cannot change"`.
  - `pub async fn refusal(conn: &mut PgConnection, user_id: &str, op: &ValidOp, current: Option<&Row>) -> Result<Option<&'static str>, sqlx::Error>`
    in `apply/task_types.rs`. Use whatever type `lock_current` returns
    for `current`. A refusal is answered `409`.

The rule, in order:

1. Any DELETE: no refusal.
2. `time_entries`:
   - On a PUT, refuse with `HOLDS_NO_TIME` when the task its `task_id`
     names does not track time.
   - On a PATCH that names `task_id`, do the same check.
   - A PATCH without `task_id` (stop, banking, a note) is never refused.
3. `tasks`:
   - A PATCH that names `task_type` with a value different from
     `current`'s is refused with `TYPE_FIXED`.
   - So is a PUT on an existing row whose `task_type` differs.
   - A PUT of a new row is never refused.

- [ ] **Step 1: Write the failing tests:**
  - `time_entry_on_todo_task_rejected` (409, reason `HOLDS_NO_TIME`);
  - `time_entry_on_timed_task_applies`;
  - `move_onto_todo_rejected`;
  - `stop_on_todo_entry_applies` (seed a running entry directly in SQL
    on a to-do task; a PATCH setting `end`/`duration` applies);
  - `delete_entry_on_todo_applies`;
  - `task_type_change_rejected` (`TYPE_FIXED`);
  - `task_patch_without_type_applies`;
  - `unknown_type_holds_no_time`.
- [ ] **Step 2: Run them.** `cargo test` in `server/` with compose
      Postgres. Expected: FAIL.
- [ ] **Step 3: Implement both modules and the call in `run()`.**
      Read the task with `SELECT task_type FROM tasks WHERE id = $1 AND
user_id = $2`, the way `parents.rs:79-93` does. A missing task is left
      to `missing_parent`.
- [ ] **Step 4: Run the checks.** `cargo test`, `cargo fmt --check`,
      `cargo clippy -- -D warnings` and `cargo sqlx prepare -- --all-targets`
      (this updates `.sqlx/`; commit it). Everything passes.
- [ ] **Step 5: Commit** `feat(server): refuse time on to-do tasks and
task type changes`.

### Task 5: Server — MCP and REST

**Files:**

- Modify:
  - `server/src/ops/tasks.rs:148-214` (`create` gains
    `task_type: Option<&str>`);
  - `server/src/ops/reads.rs:31-45, 253-280` (`TaskRow.task_type`);
  - `server/src/ops/timers.rs:254-316` (`start`);
  - `server/src/ops/entries.rs:263-313` (add) and `:318-400` (update);
  - `server/src/mcp/server.rs:107-138` (`create_task` gets the optional
    `task_type` parameter, with a description), plus the `start_timer`
    (171-200) and `add_time_entry` (421-450) callers if they need it;
  - `server/src/rest/table.rs:81` and its request struct.

**Interfaces:**

- Consumes: `tracks_time`, `KNOWN` and `HOLDS_NO_TIME` from Task 4.
- Produces:
  - `ops::tasks::create(…, task_type: Option<&str>)`:
    - A type outside `KNOWN` → `OpError::Invalid`.
    - Not given → the project's `default_task_type`, read in the query
      that reads the project.
  - Task reads return `task_type`.
  - `ops::timers::start`, `ops::entries::add` and `ops::entries::update`
    (with a new task) return
    `OpError::Refused("This task is a to-do and holds no time.")` before
    writing.

- [ ] **Step 1: Write the failing tests** (in the ops/MCP tests):
  - `create_task_uses_project_default`;
  - `create_task_explicit_type`;
  - `create_task_unknown_type_invalid`;
  - `start_timer_on_todo_refused_with_message`;
  - `add_time_entry_on_todo_refused`;
  - `update_time_entry_onto_todo_refused`;
  - `list_tasks_returns_task_type`.
- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement it.** Each early refusal checks the task row it
      already loads (`reads::task`), so it needs no extra query.
- [ ] **Step 4: Run the same four checks as Task 4.**
- [ ] **Step 5: Commit** `feat(server): create_task takes a task type;
timers and entries refuse to-dos`.

### Task 6: Creating tasks with a type, and the project default

**Files:**

- Create: `src/components/task/TaskTypeControl.vue` (+ test)
- Modify:
  - `src/components/TaskModal.vue:19-27, 126-128` (the emitted payload
    gains `taskType`);
  - `src/composables/useCreateTask.ts:11-16, 44-66` (`NewTaskPayload`
    gains `taskType?: TaskType`; pass it to `tasks.create`);
  - `src/stores/tasks.ts:292`;
  - `src/components/ProjectForm.vue:11-24, 45, 52-55` (payload, dirty
    check, control);
  - `src/pages/project/[id]/edit.vue:70`;
  - `src/components/AddDayTimeModal.vue:96-104` (create `'timed'`);
  - `src/utils/applyImportPlan.ts:206, 219` (create `'timed'`);
  - `src/i18n/index.ts` (`task` and `project` blocks, EN and DE).

**Interfaces:**

- Consumes: `TASK_TYPES`, `TaskType` and `DEFAULT_TASK_TYPE` (Task 1);
  `createTask` resolves a missing type (Task 3).
- Produces:
  - `<TaskTypeControl v-model="type" name="task-type" />`. It lists
    `TASK_TYPES` and takes more types without changes: a segmented
    control, one labelled radio per type.
  - i18n keys:
    - `taskType.timed`: "Timed" / "Mit Zeiterfassung"
    - `taskType.todo`: "To-do" / "To-do"
    - `task.typeLabel`: "Task type" / "Aufgabenart"
    - `project.defaultTaskType`: "New tasks" / "Neue Aufgaben"
    - `project.defaultTaskTypeHint`: "The type new tasks in this project
      start with. Existing tasks keep theirs." / "Mit dieser Art beginnen
      neue Aufgaben in diesem Projekt. Bestehende behalten ihre."

- [ ] **Step 1: Write the failing tests:**
  - TaskModal `starts at the project's default type`;
  - TaskModal `resets the type when the project changes`;
  - TaskModal `emits the chosen type`;
  - ProjectForm `saves the default task type` and `marks the form dirty
when it changes`;
  - `useCreateTask passes the type through`;
  - `applyImportPlan creates timed tasks in a to-do project`;
  - AddDayTimeModal `new task is timed in a to-do project`.
- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement it.** Keep TaskModal's script under 200 lines;
      the control lives in its own component.
- [ ] **Step 4: Run** `pnpm test` and `pnpm lint`. Both pass.
- [ ] **Step 5: Commit** `feat: choose a task's type when creating it;
a project's default type`.

### Task 7: Timer paths never offer a to-do

**Files:**

- Modify:
  - `src/composables/useOfferedTask.ts`;
  - `src/composables/useGroupTimer.ts:15-20`, plus a new
    `hasTimedTasks(headId)`;
  - `src/composables/useTimerControls.ts:36-53` (if `startable` or
    `startId` don't already go through `useOfferedTask`);
  - `src/stores/breaks.ts:157-164`;
  - `src/composables/useTimePrompt.ts:175`.

**Interfaces:**

- Consumes: `tracksTime` (Task 1).
- Produces:
  - `useOfferedTask()(id)` is false for a task whose type doesn't track
    time.
  - `useGroupTimer().openTaskIds` (still internal) skips those tasks.
  - New export: `hasTimedTasks(headId: string): boolean`, true when the
    group has at least one open task that tracks time.

- [ ] **Step 1: Write the failing tests:**
  - `a todo is not offered`;
  - `playGroup starts only the timed tasks of a mixed group` (head is a
    to-do, children are 1 timed and 1 to-do → `resumeTasks` is called
    with only the timed id);
  - `hasTimedTasks is false for a group of only to-dos`;
  - `break end does not resume a todo` (the break store's resume list,
    built from tasks that include a to-do, leaves the to-do out);
  - `resume last task skips to-dos`.
- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement it.** Route every filter through
      `useOfferedTask` or `tracksTime`.
- [ ] **Step 4: Run** `pnpm test`. It passes.
- [ ] **Step 5: Commit** `feat: timers never offer a to-do task`.

### Task 8: Cards and the task page hide time controls

**Files:**

- Modify:
  - `src/components/TaskCard.vue:82-88, 184-215`;
  - `src/components/tasks/TaskListCard.vue:61, 79-81`;
  - `src/components/task/TaskGroupLane.vue` (show only when
    `hasTimedTasks`);
  - `src/components/TaskPlayer.vue:62-131`;
  - `src/composables/useTaskTimerActions.ts:60-88` (defensive: `play`
    returns early on a to-do).

**Interfaces:**

- Consumes: `tracksTime` (Task 1), `hasTimedTasks` (Task 7).
- Produces: nothing new. For a task that doesn't track time, these are
  not rendered:
  - the transport lane;
  - the track-alongside button;
  - the phone swipe;
  - `TaskTotal` and its edit link;
  - the task page player's controls.

- [ ] **Step 1: Write the failing tests:**
  - `todo card has no play, alongside or total`;
  - `done todo card has no play` (the Done list);
  - `group lane shows for a to-do head with a timed child`;
  - `group lane hidden for a group of only to-dos`;
  - `task page player has no controls for a todo`;
  - `swipe does nothing on a todo`.
- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement it.** The design doesn't say what fills the
      gap the missing controls leave. The card must not look broken; that
      is your call.
- [ ] **Step 4: Run** `pnpm test` and `pnpm lint`. Then run `pnpm
audit:phone --states` with the demo to-do project from Task 10 if it
      already exists, and look at the card screenshots.
- [ ] **Step 5: Commit** `feat: to-do tasks show no time controls`.

### Task 9: Task details and the time pickers

**Files:**

- Modify:
  - `src/components/TaskDetails.vue:224-232, 247-249, 291-297`;
  - `src/components/task/TaskFieldsSection.vue:62`;
  - `src/components/AddDayTimeModal.vue` (the task picker list,
    `TaskPickerModal` usage at 17 and 208);
  - `src/pages/history.vue:261-265`.

**Interfaces:**

- Consumes: `tracksTime` (Task 1).
- Produces:
  - `TaskDetails` on a to-do renders neither `TaskTimeField` nor
    `TaskHistory` nor `EditTimeModal`.
  - The created date and `TaskAgentWork` stay.
  - `TaskFieldsSection` hides `TaskRateField` on a to-do.
  - The add-time task picker and the history page's task select never
    list a to-do.

- [ ] **Step 1: Write the failing tests:**
  - TaskDetails `hides time, history and rate on a todo`;
  - TaskDetails `keeps the created date and agent work on a todo`;
  - TaskDetails `shows them on a timed task`;
  - AddDayTimeModal `picker lists no to-dos`;
  - history `task select lists no to-dos`.
- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement it.** If `TaskPickerModal` takes a filter prop,
      pass `tracksTime`. Otherwise add an optional
      `filter?: (t: Task) => boolean` prop.
- [ ] **Step 4: Run** `pnpm test` and `pnpm lint`. Both pass.
- [ ] **Step 5: Commit** `feat: to-do task details hide time, history
and rate`.

### Task 10: The refusal message, change history, demo data, changelog

**Files:**

- Modify:
  - `src/utils/describeRejection.ts:178-195`;
  - `src/i18n/index.ts` (`sync.rejections.reasons.taskHoldsNoTime`,
    `taskTypeFixed`, and `changeHistory.fields.task_type` /
    `default_task_type`, in EN and DE);
  - `src/components/ChangeHistory.vue`, if fields are listed there;
  - `src/demo/demoSeed.ts` (one project with
    `defaultTaskType: 'todo'` and three to-do tasks, one of them done);
  - the UI that shows `TaskHoldsNoTimeError`, if any path can reach it
    (show `errors.taskHoldsNoTime`);
  - `CHANGELOG.md` ("## Unreleased").

**Interfaces:**

- Consumes: the server reason strings `HOLDS_NO_TIME` and `TYPE_FIXED`
  (Task 4), copied verbatim into a `SERVER_REASONS` map. The text is the
  contract; a test pins it.

- [ ] **Step 1: Write the failing tests:**
  - `describeRejection translates the to-do refusal` (code 409, reason
    `'the task is a to-do and holds no time'` → the i18n text);
  - `… the type-change refusal`;
  - `an unknown server reason is still shown as sent`;
  - demoSeed `has a to-do project`.
- [ ] **Step 2: Run them.** They fail.
- [ ] **Step 3: Implement it.** Add a `SERVER_REASONS` map next to
      `LOCAL_REASONS`, matched on code 409 and the exact text.
- [ ] **Step 4: Write the CHANGELOG line:** "Projects can hold to-do
      tasks: tasks you tick off without tracking time. Choose the type when
      you create a task, and set a project's default in its settings."
- [ ] **Step 5: Run the full verification.**
  - `pnpm test`, `pnpm lint`, `pnpm format:check` and `pnpm build`.
  - The `cargo test`, `fmt` and `clippy` checks for `src-tauri/` and
    `server/`, plus `sqlx prepare --check`.
  - `pnpm audit:phone --states`, then look at the screenshots of the
    demo to-do project: the cards, the details and the new-task dialog.
- [ ] **Step 6: Commit** `feat: translate to-do refusals; demo to-do
project; changelog`.

### After the branch is merged and the server is deployed (not part of this branch)

- The Claude Code plugin (its own public repository) passes
  `task_type: "timed"` to `create_task`. It is a separate change, made
  only once the server with Task 5 is live.
