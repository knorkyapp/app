-- A task field can belong to a client or a project instead of to its whole
-- workspace (server migration 0024, protocol 13). Both empty: the
-- workspace's field, as before.
-- Added rather than rebuilt, so the columns follow `_extra` (as in
-- schema.sql): rebuilding `task_fields` would drop a table that
-- `task_field_values` points at while foreign keys are on. A value an older
-- build received from sync waited in `_extra` and is moved into its column.
ALTER TABLE task_fields ADD COLUMN client_id TEXT REFERENCES clients(id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE task_fields ADD COLUMN project_id TEXT REFERENCES projects(id) DEFERRABLE INITIALLY DEFERRED;
UPDATE task_fields
   SET client_id = json_extract(_extra, '$.client_id'),
       project_id = json_extract(_extra, '$.project_id'),
       _extra = nullif(json_remove(_extra, '$.client_id', '$.project_id'), '{}')
 WHERE json_valid(_extra);
CREATE INDEX IF NOT EXISTS idx_task_fields_client ON task_fields(client_id);
CREATE INDEX IF NOT EXISTS idx_task_fields_project ON task_fields(project_id);
