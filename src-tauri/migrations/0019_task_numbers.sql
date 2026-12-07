-- Task numbers: `number` is the task's short number in its project (#1, #2,
-- ...), given out by the server and synced down; a task created here has none
-- until the server's arrives. Added rather than rebuilt, so the column
-- follows `_extra` (as in schema.sql). A number an older build received from
-- sync waited in `_extra` and is moved into its column.
ALTER TABLE tasks ADD COLUMN number INTEGER;
UPDATE tasks
   SET number = json_extract(_extra, '$.number'),
       _extra = nullif(json_remove(_extra, '$.number'), '{}')
 WHERE json_valid(_extra)
   AND json_type(_extra, '$.number') IS NOT NULL;
