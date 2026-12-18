-- A to-do made from a line of a note remembers the note: `note_id` is its id.
-- No foreign key and no check that the note exists: the task outlives its
-- note. Added rather than rebuilt, so the column follows `_extra` (as in
-- schema.sql). A value an older build received from sync waited in `_extra`
-- and is moved into its column.
ALTER TABLE tasks ADD COLUMN note_id TEXT;
UPDATE tasks
   SET note_id = json_extract(_extra, '$.note_id'),
       _extra = nullif(json_remove(_extra, '$.note_id'), '{}')
 WHERE json_valid(_extra)
   AND json_type(_extra, '$.note_id') IS NOT NULL;
