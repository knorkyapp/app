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
  _extra       TEXT
);
CREATE INDEX IF NOT EXISTS idx_notes_workspace ON notes(workspace_id);
