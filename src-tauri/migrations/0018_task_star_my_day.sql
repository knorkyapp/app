-- Important and My Day: `starred` marks a task as important (0 or 1);
-- `my_day` is the day it was picked for My Day, as YYYY-MM-DD, or none.
-- Added rather than rebuilt, so the columns follow `_extra` (as in schema.sql).
-- A value an older build received from sync waited in `_extra` and is moved
-- into its column.
ALTER TABLE tasks ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN my_day TEXT;
UPDATE tasks
   SET starred = coalesce(json_extract(_extra, '$.starred'), 0),
       my_day = json_extract(_extra, '$.my_day'),
       _extra = nullif(json_remove(_extra, '$.starred', '$.my_day'), '{}')
 WHERE json_valid(_extra)
   AND (json_type(_extra, '$.starred') IS NOT NULL OR json_type(_extra, '$.my_day') IS NOT NULL);
