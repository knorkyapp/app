-- Breaks: time tracked as not working. Their own table, never time entries,
-- so no sum of work time can include them. No task and no workspace: a break
-- belongs to the person. No duration column: the length is end - start.
CREATE TABLE IF NOT EXISTS breaks (
  id                TEXT PRIMARY KEY,
  start_time        TEXT NOT NULL,
  end_time          TEXT,
  note              TEXT NOT NULL DEFAULT '',
  owner_device_id   TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  _extra            TEXT
);
CREATE INDEX IF NOT EXISTS idx_breaks_start ON breaks(start_time);
