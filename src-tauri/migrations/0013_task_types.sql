-- Task types: a task is `timed` or `todo`; a project's `default_task_type`
-- is what a new task in it starts as.
-- Added rather than rebuilt, so the columns follow `_extra` (as in schema.sql):
-- rebuilding `projects` or `tasks` would drop tables others point at while
-- foreign keys are on. A value an older build received from sync waited in
-- `_extra` and is moved into its column.
ALTER TABLE projects ADD COLUMN default_task_type TEXT NOT NULL DEFAULT 'timed';
UPDATE projects
   SET default_task_type = coalesce(json_extract(_extra, '$.default_task_type'), 'timed'),
       _extra = nullif(json_remove(_extra, '$.default_task_type'), '{}')
 WHERE json_valid(_extra);

ALTER TABLE tasks ADD COLUMN task_type TEXT NOT NULL DEFAULT 'timed';
UPDATE tasks
   SET task_type = coalesce(json_extract(_extra, '$.task_type'), 'timed'),
       _extra = nullif(json_remove(_extra, '$.task_type'), '{}')
 WHERE json_valid(_extra);
