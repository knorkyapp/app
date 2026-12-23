-- Canonical schema. Shared by the Rust (rusqlite) desktop adapter and,
-- later, the SQLite-WASM web adapter. All timestamps are ISO-8601 UTC strings.
-- Money is integer cents. Booleans are INTEGER 0/1. Soft delete via deleted_at.
--
-- A column added after this point must be nullable or have a default: rows
-- written by an older app arrive without it.

CREATE TABLE IF NOT EXISTS workspaces (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  color             TEXT NOT NULL,
  icon              TEXT NOT NULL DEFAULT '',
  organization_id   TEXT,
  hourly_rate_cents INTEGER,
  currency          TEXT NOT NULL DEFAULT 'EUR',
  sort_order        INTEGER NOT NULL DEFAULT 0,
  archived          INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  -- Server columns this app version does not know, as JSON. Never read by
  -- the app; see the sync spec, Version skew.
  _extra            TEXT,
  -- after `_extra`: migration 12 adds it to an existing table (see there)
  in_daily_total INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS clients (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL REFERENCES workspaces(id) DEFERRABLE INITIALLY DEFERRED,
  name              TEXT NOT NULL,
  color             TEXT NOT NULL,
  icon              TEXT NOT NULL DEFAULT '',
  hourly_rate_cents INTEGER,
  currency          TEXT NOT NULL DEFAULT 'EUR',
  lexware_contact_id  TEXT,
  tax_type            TEXT NOT NULL DEFAULT 'net',
  tax_rate_percentage REAL NOT NULL DEFAULT 19,
  -- DEAD: superseded by the client_goals table. Kept only so the one-time
  -- backfill in db.rs can SELECT them against a freshly created database.
  -- Removing them needs a migration system, which this project does not have.
  goal_min_minutes     INTEGER,
  goal_desired_minutes INTEGER,
  archived          INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  _extra            TEXT,
  -- after `_extra`: migration 8 adds them to an existing table (see there)
  sevdesk_contact_id   TEXT,
  easybill_customer_id TEXT
);

CREATE TABLE IF NOT EXISTS client_goals (
  id         TEXT PRIMARY KEY,
  client_id  TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label      TEXT NOT NULL DEFAULT '',
  minutes    INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  _extra     TEXT
);

CREATE TABLE IF NOT EXISTS projects (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL REFERENCES workspaces(id) DEFERRABLE INITIALLY DEFERRED,
  client_id         TEXT REFERENCES clients(id) DEFERRABLE INITIALLY DEFERRED,
  name              TEXT NOT NULL,
  color             TEXT NOT NULL,
  hourly_rate_cents INTEGER,
  archived          INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  _extra            TEXT,
  -- after `_extra`: migration 13 adds it to an existing table (see there)
  default_task_type TEXT NOT NULL DEFAULT 'timed'
);

CREATE TABLE IF NOT EXISTS tasks (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL REFERENCES projects(id) DEFERRABLE INITIALLY DEFERRED,
  parent_id         TEXT REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED,
  title             TEXT NOT NULL,
  estimate_minutes  INTEGER,
  billable          INTEGER NOT NULL DEFAULT 1,
  done              INTEGER NOT NULL DEFAULT 0,
  notes             TEXT NOT NULL DEFAULT '',
  sort_order        INTEGER NOT NULL DEFAULT 0,
  hourly_rate_cents INTEGER,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  _extra            TEXT,
  -- after `_extra`: migration 13 adds it to an existing table (see there)
  task_type         TEXT NOT NULL DEFAULT 'timed',
  -- the day it is due, YYYY-MM-DD; migration 16 adds it after `task_type`
  due_date          TEXT,
  -- important (0 or 1) and the day it was picked for My Day, YYYY-MM-DD;
  -- migration 18 adds both after `due_date`
  starred           INTEGER NOT NULL DEFAULT 0,
  my_day            TEXT,
  -- the task's number in its project, given out by the server; migration 19
  -- adds it after `my_day`
  number            INTEGER,
  -- the note this to-do was made from, if any; no foreign key, the task
  -- outlives its note. Migration 21 adds it after `number`
  note_id           TEXT
);

CREATE TABLE IF NOT EXISTS time_entries (
  id                TEXT PRIMARY KEY,
  task_id           TEXT NOT NULL REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED,
  note              TEXT NOT NULL DEFAULT '',
  start_time        TEXT NOT NULL,
  end_time          TEXT,
  duration_ms       INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  -- Which device is banking this entry's credited duration. Every device shows
  -- a running entry and counts it up; only the owner writes duration_ms, or two
  -- devices would write the same column from their own clocks and, under
  -- parallel tracking, credit more time than actually elapsed.
  owner_device_id   TEXT,
  -- When the owner last banked. A stale heartbeat is how another device knows
  -- it may take over — a closed laptop lid otherwise freezes the clock.
  heartbeat_at      TEXT,
  _extra            TEXT
);

-- A break: time tracked as not working. Its own table, never a time entry, so
-- no sum of work time can include it. No task and no workspace: a break
-- belongs to the person. No duration: the length is end_time - start_time.
CREATE TABLE IF NOT EXISTS breaks (
  id                TEXT PRIMARY KEY,
  start_time        TEXT NOT NULL,
  -- NULL while the break is running
  end_time          TEXT,
  note              TEXT NOT NULL DEFAULT '',
  -- The device that started the break: ending it there resumes that device's
  -- tasks.
  owner_device_id   TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  _extra            TEXT
);

-- A task's link to an issue (or pull request) in an external tracker. A task
-- holds any number of them, and an issue may be linked to several tasks.
-- `id` is derived,
-- never random: "task:source:external_id" (links made before several were
-- allowed keep "task:source"). Two devices linking the same issue to the same
-- task produce the same id, so the second write is an update rather than a
-- duplicate. PowerSync also requires a single text `id` on every synced
-- table, which this satisfies at the same time.
CREATE TABLE IF NOT EXISTS task_links (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  source      TEXT NOT NULL,
  external_id TEXT NOT NULL,
  -- Unknown until the tracker is connected (a link imported from a backup).
  identifier  TEXT,
  url         TEXT,
  linked_at   TEXT NOT NULL,
  -- The issue's state as the tracker last reported it, for the task's badge:
  -- `status` one of backlog/todo/inProgress/done/canceled, `status_name` the
  -- tracker's own name for it (Linear's workflow state, GitHub's state).
  -- Both null until the first status sync.
  status      TEXT,
  status_name TEXT,
  _extra      TEXT
);
-- One issue may be linked to several tasks: the app warns, never refuses.
CREATE INDEX IF NOT EXISTS idx_task_links_external ON task_links(source, external_id);
CREATE INDEX IF NOT EXISTS idx_task_links_task ON task_links(task_id);

CREATE TABLE IF NOT EXISTS tags (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) DEFERRABLE INITIALLY DEFERRED,
  name         TEXT NOT NULL,
  color        TEXT NOT NULL,
  archived     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  _extra       TEXT
);

-- `id` is derived from the pair below, never random: two devices tagging the
-- same task with the same tag must produce the same id, so the second write is
-- an update rather than a duplicate. PowerSync also requires a single text `id`
-- on every synced table, which this satisfies at the same time.
CREATE TABLE IF NOT EXISTS task_tags (
  id      TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  tag_id  TEXT NOT NULL REFERENCES tags(id)  ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  _extra  TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_tags_pair ON task_tags(task_id, tag_id);

-- A workspace's task fields (its task template) and each task's values.
-- `config` and `value` are JSON. A value's `id` is derived from the pair
-- (`task_id:field_id`), never random, so two devices writing the same field
-- of the same task produce an update rather than a duplicate. Clearing a
-- value deletes its row (the server never clears a stored `deleted_at`).
CREATE TABLE IF NOT EXISTS task_fields (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) DEFERRABLE INITIALLY DEFERRED,
  label        TEXT NOT NULL,
  type         TEXT NOT NULL,
  config       TEXT NOT NULL DEFAULT '{}',
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  _extra       TEXT,
  -- after `_extra`: migration 15 adds them to an existing table (see there).
  -- Both empty: the workspace's field. Set: only that client's or project's.
  client_id    TEXT REFERENCES clients(id) DEFERRABLE INITIALLY DEFERRED,
  project_id   TEXT REFERENCES projects(id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS idx_task_fields_workspace ON task_fields(workspace_id);
CREATE INDEX IF NOT EXISTS idx_task_fields_client ON task_fields(client_id);
CREATE INDEX IF NOT EXISTS idx_task_fields_project ON task_fields(project_id);

CREATE TABLE IF NOT EXISTS task_field_values (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED,
  field_id    TEXT NOT NULL REFERENCES task_fields(id) DEFERRABLE INITIALLY DEFERRED,
  value       TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT,
  _extra      TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_field_values_pair ON task_field_values(task_id, field_id);
CREATE INDEX IF NOT EXISTS idx_task_field_values_task ON task_field_values(task_id);

CREATE TABLE IF NOT EXISTS saved_views (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) DEFERRABLE INITIALLY DEFERRED,
  name         TEXT NOT NULL,
  query_json   TEXT NOT NULL,
  group_by     TEXT NOT NULL,
  -- 'overview' | 'detailed'. Defaulted so a database written before saved
  -- views carried a mode gains the column with the only value those rows
  -- could have meant (see ensure_saved_view_mode_column in db.rs).
  mode         TEXT NOT NULL DEFAULT 'overview',
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  _extra       TEXT
);

CREATE INDEX IF NOT EXISTS idx_entries_start ON time_entries(start_time);
CREATE INDEX IF NOT EXISTS idx_breaks_start ON breaks(start_time);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_projects_client ON projects(client_id);
CREATE INDEX IF NOT EXISTS idx_workspaces_sort ON workspaces(sort_order);
CREATE INDEX IF NOT EXISTS idx_clients_workspace ON clients(workspace_id);
CREATE INDEX IF NOT EXISTS idx_projects_workspace ON projects(workspace_id);
CREATE INDEX IF NOT EXISTS idx_client_goals_client ON client_goals(client_id);
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id);
CREATE INDEX IF NOT EXISTS idx_tags_workspace        ON tags(workspace_id);
CREATE INDEX IF NOT EXISTS idx_task_tags_tag         ON task_tags(tag_id);
CREATE INDEX IF NOT EXISTS idx_saved_views_workspace ON saved_views(workspace_id);

-- What has already been billed. No unique key on (client_id, month): a second
-- invoice for the same month is legitimate (a correction, a forgotten task).
-- The guard against an accidental repeat is a confirmation in the UI.
CREATE TABLE IF NOT EXISTS invoice_exports (
  id           TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES clients(id) DEFERRABLE INITIALLY DEFERRED,
  month        TEXT NOT NULL,
  provider     TEXT NOT NULL DEFAULT 'lexware',
  external_id  TEXT NOT NULL,
  total_cents  INTEGER NOT NULL,
  currency     TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  _extra       TEXT
);
CREATE INDEX IF NOT EXISTS idx_invoice_exports_client_month
  ON invoice_exports(client_id, month);

-- The month plan's working days, where the user changed one: a row says
-- whether that day ('YYYY-MM-DD', local) is a working day. A day without a row
-- is one if it falls Monday to Friday. One calendar for all clients. No unique
-- key on `day`: two devices offline can each write a row for the same day, and
-- the newest one counts (src/storage/sql/workingDays.ts).
CREATE TABLE IF NOT EXISTS working_days (
  id           TEXT PRIMARY KEY,
  day          TEXT NOT NULL,
  working      INTEGER NOT NULL,
  -- the working day's own time, in minutes; NULL: the plan spreads the goal over it
  minutes      INTEGER,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  _extra       TEXT
);
CREATE INDEX IF NOT EXISTS idx_working_days_day ON working_days(day);

-- What coding agents (Claude Code, Codex, ...) worked and spent, one row per
-- agent, day, task and session. The server writes it; the apps only read it.
-- Never the person's working time: nothing that totals time_entries reads
-- this. `id` is built by the server (`aw:{agent}:{day}:{task_id or -}:{session_id}`).
-- `day` is 'YYYY-MM-DD'; `work_ms` is the agent's busy time, not wall time.
CREATE TABLE IF NOT EXISTS agent_work (
  id                 TEXT PRIMARY KEY,
  agent              TEXT NOT NULL,
  session_id         TEXT NOT NULL,
  day                TEXT NOT NULL,
  task_id            TEXT REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED,
  project_id         TEXT REFERENCES projects(id) DEFERRABLE INITIALLY DEFERRED,
  model              TEXT NOT NULL DEFAULT '',
  started_at         TEXT NOT NULL,
  last_at            TEXT NOT NULL,
  work_ms            INTEGER NOT NULL DEFAULT 0,
  turns              INTEGER NOT NULL DEFAULT 0,
  input_tokens       INTEGER NOT NULL DEFAULT 0,
  output_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  deleted_at         TEXT,
  _extra             TEXT,
  -- until when the agent counts as working on it right now, or none; set by the
  -- server. Migration 23 adds it after `_extra`
  working_until      TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_work_day ON agent_work(day);
CREATE INDEX IF NOT EXISTS idx_agent_work_task ON agent_work(task_id);

-- Settings that belong to the account, not to one device, so the server and
-- every device agree on them (the AI assistant may start a break only when
-- breaks are on). One row per setting `name`; `value` is JSON. No unique key
-- on `name`: two devices offline can each write a row, and the newest counts.
CREATE TABLE IF NOT EXISTS account_settings (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  value        TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  _extra       TEXT
);
CREATE INDEX IF NOT EXISTS idx_account_settings_name ON account_settings(name);

-- The dashboard's widgets, which the AI chat builds: one row per widget.
-- `spec` is the widget's json-render spec as JSON, written against widget
-- catalog `catalog_version`; `layout` is its place in the grid as JSON
-- ({x, y, w, h}). One dashboard per account for now, so no parent key.
CREATE TABLE IF NOT EXISTS dashboard_widgets (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  spec            TEXT NOT NULL,
  layout          TEXT NOT NULL,
  catalog_version INTEGER NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT,
  _extra          TEXT
);

-- A note: Markdown, or for an encrypted note the JSON envelope the device made.
-- At most one of `client_id` and `project_id` is set, `workspace_id` always;
-- a project's note finds its client through the project.
CREATE TABLE IF NOT EXISTS notes (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) DEFERRABLE INITIALLY DEFERRED,
  client_id    TEXT REFERENCES clients(id) DEFERRABLE INITIALLY DEFERRED,
  project_id   TEXT REFERENCES projects(id) DEFERRABLE INITIALLY DEFERRED,
  -- 'normal' | 'encrypted'; fixed when the note is created
  type         TEXT NOT NULL,
  title        TEXT NOT NULL,
  -- Markdown, or for an encrypted note the JSON envelope the device made
  body         TEXT NOT NULL,
  -- which version `body` is, and the one it was written on top of
  body_rev     TEXT NOT NULL,
  body_base    TEXT,
  -- the day the note is about, YYYY-MM-DD
  note_date    TEXT NOT NULL,
  -- the note this one is a conflicting copy of (no foreign key: that one may go)
  conflict_of  TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  _extra       TEXT,
  -- pinned first in every list of notes (0 or 1), and the colour of its card:
  -- a name from NOTE_COLORS, or none. Migration 22 adds both after `_extra`
  pinned       INTEGER NOT NULL DEFAULT 0,
  color        TEXT
);
CREATE INDEX IF NOT EXISTS idx_notes_workspace ON notes(workspace_id);

-- Operations the server refused permanently, recorded before the upload
-- queue is told to forget them. After that the next checkpoint removes the
-- change from this device (a rejected insert is deleted, a rejected edit is
-- rolled back), so this row is the only copy of what was lost.
-- See docs/2026-09-28-sync-service-findings.md.
CREATE TABLE IF NOT EXISTS sync_rejections (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name   TEXT NOT NULL,
  row_id       TEXT NOT NULL,
  op           TEXT NOT NULL,            -- PUT | PATCH | DELETE
  data         TEXT,                     -- the operation's columns, JSON
  local_row    TEXT,                     -- the whole row as this device had it, JSON
  code         INTEGER NOT NULL,         -- 400 | 403 | 409
  reason       TEXT NOT NULL,
  rejected_at  TEXT NOT NULL,
  dismissed_at TEXT
);
