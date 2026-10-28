-- A workspace's task fields (its task template) and each task's values.
-- `config` and `value` are JSON as text. A value's id is `task_id:field_id`,
-- so two devices writing the same field of the same task update one row.
CREATE TABLE IF NOT EXISTS task_fields (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL,
  label             TEXT NOT NULL,
  type              TEXT NOT NULL,
  config            TEXT NOT NULL DEFAULT '{}',
  sort_order        BIGINT NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON task_fields (user_id);

CREATE TABLE IF NOT EXISTS task_field_values (
  id                TEXT PRIMARY KEY,
  task_id           TEXT NOT NULL,
  field_id          TEXT NOT NULL,
  value             TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON task_field_values (user_id);
CREATE UNIQUE INDEX ON task_field_values (user_id, task_id, field_id);

-- PowerSync replicates only the tables the publication names.
ALTER PUBLICATION powersync ADD TABLE task_fields, task_field_values;
