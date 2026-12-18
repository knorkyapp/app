-- A note: Markdown, or for an encrypted note the JSON envelope the device
-- made. At most one of `client_id` and `project_id` is set, `workspace_id`
-- always. Like every mirrored table it carries no REFERENCES: the upload
-- checks the parents (`apply/parents.rs`) and the cascade follows them
-- (`apply/cascade.rs`).
CREATE TABLE IF NOT EXISTS notes (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL,
  client_id         TEXT,
  project_id        TEXT,
  -- 'normal' | 'encrypted'; fixed when the note is created
  type              TEXT NOT NULL,
  title             TEXT NOT NULL,
  -- Markdown, or for an encrypted note the JSON envelope the device made
  body              TEXT NOT NULL,
  -- which version `body` is, and the one it was written on top of
  body_rev          TEXT NOT NULL,
  body_base         TEXT,
  -- the day the note is about, YYYY-MM-DD
  note_date         TEXT NOT NULL,
  -- the note this one is a conflicting copy of (no foreign key: that one may go)
  conflict_of       TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- never a client's and a project's at once (as `task_fields_one_place`)
  CONSTRAINT notes_one_place CHECK (client_id IS NULL OR project_id IS NULL)
);
CREATE INDEX ON notes (user_id);
CREATE INDEX ON notes (user_id, conflict_of) WHERE conflict_of IS NOT NULL;

-- Whether the server ever held a version of a note's text
-- (`apply/note_conflict.rs`). By md5, because the revision comes from the
-- device: an index entry that is too long would refuse the log row.
CREATE INDEX sync_change_log_note_rev
  ON sync_change_log (user_id, md5(changed->>'body_rev'))
  WHERE table_name = 'notes';

-- PowerSync replicates only the tables the publication names.
ALTER PUBLICATION powersync ADD TABLE notes;
