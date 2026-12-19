-- A note can be pinned (`pinned`, 0 or 1: first in every list of notes) and
-- have a colour (`color`: a name such as 'yellow', or none). Neither holds any
-- of the note's text, so both stay readable for an encrypted note too.
ALTER TABLE notes ADD COLUMN pinned BIGINT NOT NULL DEFAULT 0;
ALTER TABLE notes ADD COLUMN color TEXT;
