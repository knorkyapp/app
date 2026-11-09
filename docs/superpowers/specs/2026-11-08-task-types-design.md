# Task types: to-do tasks without time

Date: 2026-11-08. Status: draft for review.

## Why

Some projects hold work that is never timed: errands, admin, a reading
list. Today every task has a play button and a time history, so such a
project gets in the way of the people using it, and a stray click records
time that means nothing.

Time trackers (Toggl Track, Clockify, Harvest) have no to-dos at all.
To-do apps (Super Productivity, TickTick) treat the timer as optional per
task. This app sits between the two: it keeps tracking first, and adds
tasks that are only to-dos.

## What it is

Every task has a **task type**. Two task types exist today:

- `timed`: the default, and what every task is now.
- `todo`: a task that can never hold time.

Every project has a **default task type for new tasks**. The new-task dialog
shows the task type, set to the project's default, and the user can change it
for this one task.

The task type is a **gate, not a different sort of data**. A `todo` is a
normal task: title, done, notes, tags, issue links, custom fields,
subtasks, ordering, archive and delete all behave as they do today. The
only differences:

- the app hides every control that starts time or adds time, and the
  task's time-related parts;
- every route that would put time on a `todo` task refuses it.

## Goals

- A project whose tasks are to-dos, with no play button anywhere for
  them.
- No time can be stored on a `todo` task, from any client, any version,
  any route.
- A task type is an enum, not a yes/no value, so later task types slot in without
  a new column.

## Non-goals

- Changing a task's type after it is created. Not possible for now. The
  design must not rule it out: a later change would add the UI, plus a
  rule for what happens to a task that already holds time.
- Any change to reports, totals, invoices, goals or exports. A `todo`
  holds no time, so they never see one.
- A different look for `todo` tasks in lists, apart from the missing
  time controls. The owner was asked; nothing was asked for. Builder's
  call if the gap left by the missing controls looks broken.

## Anti-goals

- A `todo` task that shows "0:00" or an empty history anywhere. The
  time parts are hidden, not zeroed.
- A refusal the user meets in normal use. The UI hides the routes; the
  refusals are the backstop for older apps, imports and API clients.
- An older desktop build losing or corrupting a task's type.

## Decided (by the owner)

1. A task type per task, an enum. Default `timed`.
2. Per-project default task type for new tasks.
3. A task type switch in the new-task dialog, set from the project's default.
4. The task type cannot be changed after creation, for now.
5. A `todo` task cannot be started: the play button is hidden, and a
   start through the API is refused with an error.
6. A `todo` task also refuses time added by hand.
7. Task details hide the time-related parts on a `todo`: the time-today
   field, the time history, and the hourly rate.
8. Everything else about a task stays as it is.
9. The field is named `task_type`.
10. Groups may mix types; group play starts only the timed tasks.
11. The server's `create_task` follows the project default too; the
    Claude Code plugin is changed to ask for `timed`.
12. Agent work is allowed and shown on a to-do.

## Behaviour in detail

### Data

- `tasks.task_type`: text, not null, default `'timed'`.
- `projects.default_task_type`: text, not null, default `'timed'`.
- Valid values live in one table in the frontend
  (`src/domain/taskTypes.ts`, say), with what each task type allows:
  `{ timed: { tracksTime: true }, todo: { tracksTime: false } }`. The
  UI and the storage guards ask that table ("does this task type track
  time?"), never compare against `'todo'` directly. The server has the
  same table in Rust.
- A task type the app does not know (written by a newer app) is treated as
  **not tracking time**. That is the safe side: such an app never writes
  time the server would refuse. _(My call.)_
- The column is named `task_type` (owner's choice). Plain `type` was avoided: it is a Rust
  keyword and is overloaded in the frontend. _(My call.)_

### Creating tasks

- The new-task dialog (`TaskModal.vue`) gets a task type control, set to the
  project's default whenever the project changes. Two task types today, so a
  switch or a two-option segmented control. Builder's call; it must
  take more task types later without a redesign.
- `useCreateTask` and `tasks.create` pass the task type on. With no task type
  given, the storage layer uses the project's default, the same way it
  already snapshots the project's rate (`src/storage/sql/tasks.ts`
  `insertTask`).
- The server's `create_task` (MCP and REST, `server/src/ops/tasks.rs`)
  takes an optional `task_type`, and falls back to the project's default,
  like the app _(owner's decision)_. Task reads (MCP `list_tasks`, REST)
  return `task_type`, so an assistant can see a to-do before it tries to
  time one _(my call)_.
- **The Claude Code plugin** (the public plugin repo, separate from this
  one) creates a task and starts its timer straight away. It must pass
  `task_type: "timed"` to `create_task`. That change ships in the plugin
  repo, after the server change is live. Older plugin versions keep
  working in timed projects. In a to-do project they get the refusal from
  `start_timer`, which says plainly why.
- **Exceptions that always create `timed` tasks**, whatever the project
  default, because they put time on the task straight away _(my call)_:
  - the import plan (`applyImportPlan.ts`), which adds entries to the
    tasks it creates;
  - the add-time dialog's "new task" (`AddDayTimeModal.vue`).
- The client's default "no project" project (`defaultProject.ts`) keeps
  the default `timed`.

### Project settings

- The project edit form (`ProjectForm.vue`) gets a "New tasks" control
  with the same task types. Quick-create (`ProjectModal.vue`) does not; new
  projects default to `timed`.
- Changing the project default never touches existing tasks.

### Where time controls disappear for a `todo`

Everything that starts or adds time for that task:

- the transport lane, group lane, track-alongside button and phone
  swipe on task cards (`TaskCard.vue`, `TaskListCard.vue`);
- the task page player (`TaskPlayer.vue`);
- the task's total and its edit link on the card (`TaskTotal`);
- recent/offered tasks in the player pop-up, the running sheet, the
  group timer, break resume, idle resume, "resume last task" and the
  global toggle shortcut and taskbar button. These all filter through
  `useOfferedTask` and `useTimerControls`; a `todo` is never offered;
- the task picker of the add-time dialog (`AddDayTimeModal.vue`) and
  the task select on the history page (`pages/history.vue`): a `todo`
  is not offered as a target for time.

Task details (`TaskDetails.vue`) on a `todo` hide:

- `TaskTimeField` (time today, with its edit button) and so the
  `EditTimeModal`;
- `TaskHistory`;
- `TaskRateField` inside the fields section.

The created date, which shares a row with the time field today, stays.
Claude's agent work on the task (`TaskAgentWork`) stays too: see below.

### Mixed task groups _(owner's decision)_

A group (a task with tasks dragged under it, `parentId`) may hold both
types. Dragging never checks the type.

- Group play (`useGroupTimer`) starts only the group's open **timed**
  tasks. `openTaskIds` skips to-dos.
- The group lane shows when the group holds at least one open timed
  task, even if the head is a to-do. A group with only to-dos has none.

### Agent work _(owner's decision)_

Agent work (`agent_work`: Claude's own working time, never counted as the
person's) is not time in this design's sense. It is allowed on a to-do
and shown in its details as today. No rule changes.

### Refusals (the backstop)

**Client storage layer.** `createEntry`, `startTimer` and `updateEntry`
(when it moves an entry to another task) throw if the target task's type
does not track time. This applies in both `src/storage/sql/entries.ts`
and `memoryAdapter.ts`, and is covered by the repository contract tests.
The error is a typed one the UI can show translated. The UI should never
get there.

**Server.** One rule in `apply_op` (`server/src/apply/mod.rs`), which
every write passes through: PowerSync uploads, MCP, REST and break
resume. It refuses:

- a `time_entries` insert whose task does not track time;
- a `time_entries` update that moves an entry onto such a task;
- a `tasks` update that changes `task_type`, since the task type is fixed for now.

It lets through deletes, and stopping or banking an entry that is
already running. That keeps an impossible-but-present entry removable,
the same way `STOP_COLUMNS` exempts stops from plan limits. The refusal
uses a named reason constant, as `MISSING_PARENT` does. The app
translates it (`describeRejection.ts`, `sync.rejections.reasons`)
instead of showing the server's English text.

MCP `start_timer` and `add_time_entry` should fail early, with a clear
message for the assistant ("this task is a to-do and holds no time"),
not only through the generic rule.

### Older desktop builds

An older build stores the unknown `task_type` in `_extra`, never uploads it,
and so never changes it. It still shows a play button on a `todo`. If
someone uses it, the server refuses the entry, the app's existing
"not saved" indicator shows it, and the next checkpoint removes the
entry from that device. Acceptable.

### Sync and schema mechanics

These follow the existing pattern for `in_daily_total`:

- server migration `0022_task_types.sql`;
- desktop migration `0013_task_types.sql`, which moves any value an
  older build parked in `_extra`;
- `schema.sql`, with the columns after `_extra`, and
  `ADDED_AFTER_EXTRA`;
- protocol bump 9 → 10 on all three sides, with the schema-consistency
  pins and the raw-tables fixture updated.

The PowerSync sync config needs no change (`SELECT *`).

### Everything else

- Translations, English and German: the task type names, the dialog control,
  the project setting, and the refusal reason.
- Change history: a label for `task_type` and `default_task_type`.
- Backup and restore carry the new columns on their own (`tableDump`).
- Demo data: one `todo` project with a few tasks, so the layout can be
  checked.
- `CHANGELOG.md` "Unreleased": one line, in the users' words.
- The narrow-screen audit (`pnpm audit:phone --states`) after the
  layout changes.

## Left to the builder

- The exact control for the task type (switch or segmented) and its labels.
- How the task card closes the gap the missing controls leave.
- The order of the work, and how it is split into commits.
- The Rust shape of the server's task type table.

## Open

Nothing. A reviewer read the design as its builder. The owner settled
three questions: mixed groups, how the API picks the type, and agent
work.
