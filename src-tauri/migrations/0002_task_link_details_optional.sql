-- An issue link may exist before its readable identifier and its URL are
-- known: a Super Productivity backup keeps only the tracker's own issue id,
-- and the rest is fetched once the tracker is connected. SQLite cannot drop a
-- NOT NULL in place, so the table is rebuilt with the same columns and
-- indexes. (DROP TABLE fires no triggers, so nothing is queued for upload;
-- sync reinstalls its triggers at the next start.)
CREATE TABLE task_links_new (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  source      TEXT NOT NULL,
  external_id TEXT NOT NULL,
  identifier  TEXT,
  url         TEXT,
  linked_at   TEXT NOT NULL,
  _extra      TEXT
);
INSERT INTO task_links_new (id, task_id, source, external_id, identifier, url, linked_at, _extra)
  SELECT id, task_id, source, external_id, identifier, url, linked_at, _extra FROM task_links;
DROP TABLE task_links;
ALTER TABLE task_links_new RENAME TO task_links;
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_links_pair ON task_links(task_id, source);
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_links_external
  ON task_links(source, external_id);
