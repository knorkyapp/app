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
  _extra       TEXT
);
CREATE INDEX IF NOT EXISTS idx_task_fields_workspace ON task_fields(workspace_id);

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
