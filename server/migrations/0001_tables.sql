-- Mirrors the eleven synced tables from src/storage/schema.sql: same columns,
-- same order, same NOT NULL/DEFAULTs, with SQLite TEXT -> TEXT,
-- INTEGER -> BIGINT, REAL -> DOUBLE PRECISION. No REFERENCES (no foreign
-- keys, per the plan's decisions) and no `_extra` (that column is local-only).
-- Every table gains `user_id` and `server_updated_at`, and an index on
-- `user_id`. The three local UNIQUE indexes are mirrored per user.

CREATE TABLE IF NOT EXISTS workspaces (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  color             TEXT NOT NULL,
  icon              TEXT NOT NULL DEFAULT '',
  organization_id   TEXT,
  hourly_rate_cents BIGINT,
  currency          TEXT NOT NULL DEFAULT 'EUR',
  sort_order        BIGINT NOT NULL DEFAULT 0,
  archived          BIGINT NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON workspaces (user_id);

CREATE TABLE IF NOT EXISTS clients (
  id                   TEXT PRIMARY KEY,
  workspace_id         TEXT NOT NULL,
  name                 TEXT NOT NULL,
  color                TEXT NOT NULL,
  icon                 TEXT NOT NULL DEFAULT '',
  hourly_rate_cents    BIGINT,
  currency             TEXT NOT NULL DEFAULT 'EUR',
  lexware_contact_id   TEXT,
  tax_type             TEXT NOT NULL DEFAULT 'net',
  tax_rate_percentage  DOUBLE PRECISION NOT NULL DEFAULT 19,
  -- DEAD on the client too (see schema.sql): mirrored anyway because the
  -- client still sends them.
  goal_min_minutes     BIGINT,
  goal_desired_minutes BIGINT,
  archived             BIGINT NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  deleted_at           TEXT,
  user_id              TEXT NOT NULL,
  server_updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON clients (user_id);

CREATE TABLE IF NOT EXISTS client_goals (
  id                TEXT PRIMARY KEY,
  client_id         TEXT NOT NULL,
  label             TEXT NOT NULL DEFAULT '',
  minutes           BIGINT NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON client_goals (user_id);

CREATE TABLE IF NOT EXISTS projects (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL,
  client_id         TEXT,
  name              TEXT NOT NULL,
  color             TEXT NOT NULL,
  hourly_rate_cents BIGINT,
  archived          BIGINT NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON projects (user_id);

CREATE TABLE IF NOT EXISTS tasks (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL,
  parent_id         TEXT,
  title             TEXT NOT NULL,
  estimate_minutes  BIGINT,
  billable          BIGINT NOT NULL DEFAULT 1,
  done              BIGINT NOT NULL DEFAULT 0,
  notes             TEXT NOT NULL DEFAULT '',
  sort_order        BIGINT NOT NULL DEFAULT 0,
  hourly_rate_cents BIGINT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON tasks (user_id);

CREATE TABLE IF NOT EXISTS time_entries (
  id                TEXT PRIMARY KEY,
  task_id           TEXT NOT NULL,
  note              TEXT NOT NULL DEFAULT '',
  start_time        TEXT NOT NULL,
  end_time          TEXT,
  duration_ms       BIGINT NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  owner_device_id   TEXT,
  heartbeat_at      TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON time_entries (user_id);

CREATE TABLE IF NOT EXISTS task_links (
  id                TEXT PRIMARY KEY,
  task_id           TEXT NOT NULL,
  source            TEXT NOT NULL,
  external_id       TEXT NOT NULL,
  identifier        TEXT NOT NULL,
  url               TEXT NOT NULL,
  linked_at         TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON task_links (user_id);
CREATE UNIQUE INDEX ON task_links (user_id, task_id, source);
CREATE UNIQUE INDEX ON task_links (user_id, source, external_id);

CREATE TABLE IF NOT EXISTS tags (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL,
  name              TEXT NOT NULL,
  color             TEXT NOT NULL,
  archived          BIGINT NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON tags (user_id);

CREATE TABLE IF NOT EXISTS task_tags (
  id                TEXT PRIMARY KEY,
  task_id           TEXT NOT NULL,
  tag_id            TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON task_tags (user_id);
CREATE UNIQUE INDEX ON task_tags (user_id, task_id, tag_id);

CREATE TABLE IF NOT EXISTS saved_views (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL,
  name              TEXT NOT NULL,
  query_json        TEXT NOT NULL,
  group_by          TEXT NOT NULL,
  mode              TEXT NOT NULL DEFAULT 'overview',
  sort_order        BIGINT NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON saved_views (user_id);

CREATE TABLE IF NOT EXISTS invoice_exports (
  id                TEXT PRIMARY KEY,
  client_id         TEXT NOT NULL,
  month             TEXT NOT NULL,
  provider          TEXT NOT NULL DEFAULT 'lexware',
  external_id       TEXT NOT NULL,
  total_cents       BIGINT NOT NULL,
  currency          TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON invoice_exports (user_id);
