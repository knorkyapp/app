# Task custom fields — design

Date: 2026-10-28. Status: approved (by Fable, standing in for the owner as the owner asked).

## Intent

People want to record things about a task that the app has no field for:
a ticket number from a client's own system, a cost centre, a priority, a
short note that is not the description. They define those fields once per
workspace, the workspace's "task template", and every task in that workspace
then offers them in its details.

The owner's words: custom fields for tasks, "Input, textarea, selectbox",
stored as JSON, new tables allowed, a task template in the workspace, and
a slim, well-known library rather than reinvented code.

## Goals (v1)

- A workspace has a set of **task fields**. In the UI they are called
  "Task fields" / "Aufgabenfelder". That set _is_ the task template; there
  is no template row and no second template.
- Three field types: **Text** (single line), **Multi-line text**, and
  **Selection** (single choice from a list of options).
- The fields are edited on the workspace edit page (`/workspace/:id/edit`),
  in a card between the workspace form and the danger zone. Nowhere else.
- The task details show the workspace's fields inside the existing,
  collapsed "Fields" section (`TaskFieldsSection.vue`), below the hourly
  rate.
- Values sync between devices like every other row, and work signed out on
  the desktop (local SQLite) and in the web app.
- Changes to a task's field values appear in the task's change history.
- Task search also finds a task by the text in its field values: values of
  Text and Multi-line text fields only (a Selection value is an option id
  and is not searched in v1). _(Changed during build: the task search a
  person uses, `TaskSearch.vue`, matches titles and issue ids in the
  stores, not `src/storage/sql/search.ts`; it asks the storage for the
  tasks whose field text matches, through `taskIdsWithFieldText`.)_

## Non-goals (v1)

- Number, date, checkbox and multi-select fields. They come later; the
  storage must take them without a schema change (see "Storage").
- Required fields, placeholders, help text, default values.
- Showing values anywhere but the task details and search: not on task
  cards, in reports, report filters, CSV export, backups' human formats, Super Productivity
  export, or MCP/REST tools.
- Changing a field's type after it is created.
- Several templates per workspace, or defaults for normal task properties
  (tags, description).
- A change history view for the field definitions themselves.

## Anti-goals (would make it a failure even if it works)

- Any word not in English and German, or a type shown as its code
  (`textarea`) instead of "Multi-line text" / "Mehrzeiliger Text".
- Inputs that look like a different app (a library's own styling).
- A required field that makes creating a task fail. A time tracker never
  refuses to create a task.
- Deleting a field or an option and losing values on every device. Hide,
  never cascade.
- Select values stored by their label; a whole template stored as one JSON
  blob per workspace; a task's values stored as one JSON blob the change
  history can only show as a blob.
- Components over the line caps, split "later".

## Decisions

These were decided for the owner by a delegated reviewer (Fable), as the
owner asked. Each is final for v1 unless the owner overrides it.

1. **One template per workspace, fields only.** Several named templates
   would need a picker on every create path (quick add, MCP, issue import).
2. **Field definition, v1:** label, type, options (selection only), order.
3. **Order:** up/down buttons, no drag. Works on a phone and the keyboard.
4. **Identity:** values are keyed by field id; a selection value stores the
   option id. Renaming a field or an option changes nothing stored.
5. **Removing an option:** the stored option id stays. The task's select
   shows no choice until the user picks one; the next pick overwrites it.
6. **Removing a field:** soft delete of the definition (`deleted_at`). Its
   values stay in their rows and are no longer shown. A confirm dialog says
   so ("Its values are no longer shown on tasks.").
7. **Type is fixed** after creation. To change it: delete the field, create
   a new one.
8. **Selection is single choice** in v1.
9. **Editing a value** works like the hourly rate field: a selection saves on
   change; text saves on blur and on Enter; multi-line text saves on blur.
   A failed save reverts the draft and shows a toast.
10. **Empty means no value.** Clearing a value deletes its row (or never
    writes one). An empty string is never stored. _(Changed during build:
    the server's "deleting wins" rule never clears a stored `deleted_at`, so
    a soft-deleted value set again would stay gone on other devices. Rows
    are removed, the `task_tags` way.)_
11. **A task moved to another workspace** cannot happen today (tasks never
    leave their project). If it ever can: values stay; values of fields the
    new workspace does not define are hidden, as for a removed field.
12. **Library: none new.** `zod` (already a dependency) validates the
    stored JSON at the storage boundary. FormKit, JSON-Schema form
    renderers and drag-and-drop builders were considered and rejected:
    none is both slim and styled by the app's own CSS; each brings its own
    JSON dialect, its own words to translate, and its own look, to replace
    three native inputs behind a `v-if` on the type (about 30 template
    lines). `vue-draggable-plus` is not needed because order uses buttons.
    _This goes against the owner's stated preference for a library and is
    flagged for the owner to confirm._
13. **Change history:** a value row's history is merged into the task's
    history, the way `task_links` rows already are, with the field's label
    as the line's name (the field id when the field is gone).

## Storage

"Everything as JSON" is kept where it matters: a field's configuration and
each value are JSON text. Rows are kept per field and per value, so that
two devices editing different fields never overwrite each other (sync is
last-write-wins per row).

### `task_fields` — the definitions

| column                     | type                         | notes                                                                     |
| -------------------------- | ---------------------------- | ------------------------------------------------------------------------- |
| `id`                       | TEXT PK                      |                                                                           |
| `workspace_id`             | TEXT NOT NULL                | REFERENCES workspaces(id) DEFERRABLE INITIALLY DEFERRED                   |
| `label`                    | TEXT NOT NULL                |                                                                           |
| `type`                     | TEXT NOT NULL                | `'text' \| 'textarea' \| 'select'` (later more)                           |
| `config`                   | TEXT NOT NULL DEFAULT `'{}'` | JSON. Selection: `{"options":[{"id":"…","label":"…"}]}`. Text types: `{}` |
| `sort_order`               | INTEGER NOT NULL DEFAULT 0   |                                                                           |
| `created_at`, `updated_at` | TEXT NOT NULL                |                                                                           |
| `deleted_at`               | TEXT                         | soft delete                                                               |
| `_extra`                   | TEXT                         | as on every synced table                                                  |

### `task_field_values` — the values

| column                     | type          | notes                                                                                                                                      |
| -------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                       | TEXT PK       | derived: `${task_id}:${field_id}`, so two devices writing the same field produce an update, not a duplicate (the `task_tags` pattern)      |
| `task_id`                  | TEXT NOT NULL | REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED                                                                                         |
| `field_id`                 | TEXT NOT NULL | REFERENCES task_fields(id) DEFERRABLE INITIALLY DEFERRED                                                                                   |
| `value`                    | TEXT NOT NULL | JSON. v1: a JSON string (text, or the option id). Later types store a number, a date string, a boolean or an array without a schema change |
| `created_at`, `updated_at` | TEXT NOT NULL |                                                                                                                                            |
| `deleted_at`               | TEXT          | set only when the server writes the value under a deleted task                                                                             |
| `_extra`                   | TEXT          |                                                                                                                                            |

UNIQUE index on `(task_id, field_id)`; index on `task_id`; index on
`task_fields(workspace_id)`.

### Validation

Zod schemas in `src/domain/schemas.ts` for: a field's type, its config per
type (option ids non-empty and unique, labels trimmed and non-empty), and a
value per type (v1: a non-empty string). A row whose JSON does not parse
(written by a newer app, or broken) is not shown and not overwritten
silently: the field shows no value; the row stays as it is.

### Where a new synced table must be added

Synced tables are listed by hand in many places, and tests check that the
lists agree. The full checklist, with file and line, was mapped during
design; the builder works through it. In short, both tables go into:

- **Desktop:** a new `src-tauri/migrations/0009_task_fields.sql`, its entry
  in `MIGRATIONS` (`src-tauri/src/migrations.rs`), the same DDL in
  `src/storage/schema.sql`; `src-tauri/src/sync/schema.rs` and
  `sync/rejections.rs` lists; `db/reset.rs` wipe and rebuild lists;
  `test_rows.rs`; the backfill test count.
- **Server:** a new `server/migrations/0016_task_fields.sql` (with
  `user_id`, `server_updated_at`, no REFERENCES, the `user_id` index,
  `ALTER PUBLICATION powersync ADD TABLE`); `SYNCED_TABLES`,
  `apply/parents.rs` `FOREIGN_KEYS`, `apply/cascade.rs`
  (`task_field_values` joins `DELETED_TASK_CHILDREN`),
  `capabilities/scope.rs` (values scope through `task_id` like
  `task_tags`; fields like `tags`), `capabilities/enforce.rs`
  `LIMITED_TABLES` (values like `task_tags`, fields like `tags`);
  `docker/powersync/sync-config.yaml`; the schema consistency test's column
  fingerprint; the upload test fixtures.
- **Protocol:** bump 6 → 7 in `server/src/routes/upload.rs`,
  `src-tauri/src/sync/http.rs`, `src/sync/api.ts`, as `docs/sync.md`
  requires when synced columns change.
- **Web/TS sync:** `src/sync/tables.ts` (`SYNCED_TABLES` with parents before
  children: `task_fields` after `workspaces`, `task_field_values` after
  `tasks` and `task_fields`; `FOREIGN_KEYS`), `src/sync/wipe.ts`,
  `src/sync/__fixtures__/raw-tables.json`, the backfill test.
- **Storage TS:** `Repository.ts`, `src/storage/sql/` (a new module for
  each table or one for both), `sqlAdapter.ts`, `memoryAdapter.ts`,
  `repository.contract.ts`, `dataFingerprint.ts`, `tableDump.ts`
  (complete backups carry both tables).
- **Deletes:** a task's hard delete removes its value rows, like
  `task_tags`. A workspace delete does not cascade to `task_fields`,
  matching `tags`.
- **Docs:** `docs/sync.md` ("thirteen synced tables" becomes fifteen, the
  table list), and the other places that say "thirteen".
- **Rejections:** `describeRejection.ts` names a `task_fields` row by its
  `label`; a `task_field_values` row is described through its field's
  label and its task's title.

## The app side

### Repository

New methods (names are the builder's call):

- list the fields of all workspaces (non-deleted), create a field, update a
  field against its baseline (label, config, sort order), soft-delete a
  field;
- list a task's values, set a value (`null` clears it, which deletes
  the row).

Because a value's row id is derived (`task:field`), setting a value after
it was cleared writes a row with the same id again; there is never a second
row for one task and field. The contract test covers set → clear → set
again.

A field's sort order on create is after the workspace's last field. Moving
a field up or down swaps the sort order with its neighbour.

### Store

A `taskFields` store for the definitions (`allItems`, `lookup`, per
workspace), reloaded by `reloadSynced` like `tags`. A task's values are
loaded where they are shown, and reloaded on `sync.revision`, the way
`TaskDetails` loads a task's time entries.

### Workspace edit page: the "Task fields" card

`src/pages/workspace/[id]/edit.vue` gets a card between the form and the
danger zone, built from child components from the first commit (for
example `WorkspaceFieldsCard`, a row component, an options editor), so the
page stays under its caps.

- Lists the workspace's fields in order: label (editable), type (shown as
  its translated name, not editable), up/down buttons, delete.
- A selection field shows its options: add, rename, remove, each option a
  row of its own.
- An "Add field" form: label and type.
- Saving: each change saves on its own (blur/Enter/change), like the task
  side. The workspace form's Save button is not involved.
- Deleting a field asks first (ConfirmDialog), saying its values will no
  longer be shown on tasks.
- With no fields: a short translated line saying what task fields are for,
  and the add form.

### Task details: inside the "Fields" section

`TaskFieldsSection.vue` holds the hourly rate today. Below it go the
workspace's custom fields: `TaskCustomFields.vue` with one
`TaskCustomField.vue` per field (text input, textarea, or select by type),
labelled with the field's label.

- The section stays closed by default. Its toggle shows how many fields of
  this task have a value: "Fields · 2" / "Felder · 2" (no count when 0).
- A workspace with no fields shows only the rate, plus at most a quiet
  translated link to the workspace's edit page ("Set up task fields").
- A removed option shows the select with no choice.

### Change history

`ChangeHistory` already merges the history of a task's `task_links` rows.
The value rows' histories are merged the same way. A value change is one
line named by the field's label; the old and new value are shown as text,
a selection's option id as the option's label (the id when the option is
gone).

### Demo data

The demo seed gets a few fields on a workspace (one of each type) and
values on some tasks, so the phone audit screenshots show them.

## Checks

- Tests that fail when the code is wrong: migration and `schema.sql`
  agreement (existing tests, which must pass with the new tables), zod
  rejecting a bad config and a bad value, the repository contract for both
  tables (create, update against baseline, soft delete, derived value id,
  empty clears, task hard delete removes values), the store, one render test
  per type on the task side, the editor (add, rename, reorder, option
  edits, delete with confirm), the toggle count.
- `pnpm test`, `pnpm lint`, `pnpm build`; `cargo test` in `src-tauri/` and
  `server/`.
- `pnpm audit:phone --states` at 390, 360, 320 px, with the workspace edit
  page and an open Fields section looked at by eye; the options editor at
  narrow widths is the risk.
- A `CHANGELOG.md` line under "Unreleased", and the private feature list
  updated (outside this repo).

## Left to the builder

- Module, component, store and method names.
- Whether the two tables share one SQL module.
- The exact layout of the editor card and the options editor, within the
  app's existing look (the tags settings page is the nearest pattern).
- How the change history's merge is generalised from links to value rows.
- How the toggle count reads in each language, within "Fields · 2".
