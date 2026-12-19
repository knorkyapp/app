-- A note can be pinned (`pinned`, 0 or 1: first in every list of notes) and
-- have a colour (`color`: a name such as 'yellow', or none). Neither holds any
-- of the note's text. Added rather than rebuilt, so the columns follow
-- `_extra` (as in schema.sql). A value an older build received from sync
-- waited in `_extra` and is moved into its column.
ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notes ADD COLUMN color TEXT;
UPDATE notes
   SET pinned = coalesce(json_extract(_extra, '$.pinned'), 0),
       color = json_extract(_extra, '$.color'),
       _extra = nullif(json_remove(_extra, '$.pinned', '$.color'), '{}')
 WHERE json_valid(_extra)
   AND (json_type(_extra, '$.pinned') IS NOT NULL OR json_type(_extra, '$.color') IS NOT NULL);
