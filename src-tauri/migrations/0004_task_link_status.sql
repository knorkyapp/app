-- The tracker's state of a linked issue, for the task's badge: `status` the
-- app's own category (backlog/todo/inProgress/done/canceled), `status_name`
-- the tracker's name for it. Rebuilt rather than altered so the columns sit
-- before `_extra`, as in schema.sql; a value an older build received from
-- sync waited in `_extra` and is moved into its column. (DROP TABLE fires no
-- triggers, so nothing is queued for upload; sync reinstalls its triggers at
-- the next start.)
CREATE TABLE task_links_new (
  id          TEXT PRIMARY KEY,
  task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  source      TEXT NOT NULL,
  external_id TEXT NOT NULL,
  identifier  TEXT,
  url         TEXT,
  linked_at   TEXT NOT NULL,
  status      TEXT,
  status_name TEXT,
  _extra      TEXT
);
INSERT INTO task_links_new
    (id, task_id, source, external_id, identifier, url, linked_at, status, status_name, _extra)
  SELECT id, task_id, source, external_id, identifier, url, linked_at,
         CASE WHEN json_valid(_extra) THEN json_extract(_extra, '$.status') END,
         CASE WHEN json_valid(_extra) THEN json_extract(_extra, '$.status_name') END,
         CASE
           WHEN json_valid(_extra) THEN
             nullif(json_remove(_extra, '$.status', '$.status_name'), '{}')
           ELSE _extra
         END
  FROM task_links;
DROP TABLE task_links;
ALTER TABLE task_links_new RENAME TO task_links;
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_links_pair ON task_links(task_id, source);
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_links_external
  ON task_links(source, external_id);
