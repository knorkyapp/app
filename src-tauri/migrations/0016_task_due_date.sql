-- Due dates: the day a task is due, as YYYY-MM-DD; none when it has no date.
-- Added rather than rebuilt, so the column follows `_extra` (as in schema.sql).
-- A date an older build received from sync waited in `_extra` and is moved
-- into its column.
ALTER TABLE tasks ADD COLUMN due_date TEXT;
UPDATE tasks
   SET due_date = json_extract(_extra, '$.due_date'),
       _extra = nullif(json_remove(_extra, '$.due_date'), '{}')
 WHERE json_valid(_extra) AND json_type(_extra, '$.due_date') IS NOT NULL;
