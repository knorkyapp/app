-- Until when a coding agent counts as working on the row's task right now;
-- none when it is not. The server sets it. Added rather than rebuilt, so the
-- column follows `_extra` (as in schema.sql). A value an older build received
-- from sync waited in `_extra` and is moved into its column.
ALTER TABLE agent_work ADD COLUMN working_until TEXT;
UPDATE agent_work
   SET working_until = json_extract(_extra, '$.working_until'),
       _extra = nullif(json_remove(_extra, '$.working_until'), '{}')
 WHERE json_valid(_extra)
   AND json_type(_extra, '$.working_until') IS NOT NULL;
