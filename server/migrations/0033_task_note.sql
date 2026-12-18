-- A to-do made from a line of a note remembers the note: `note_id` is its id.
-- No foreign key and no parent check: the task outlives its note, and a note
-- that is deleted leaves the id behind. Nothing reads the id on the server;
-- it syncs with the task between the account's own devices only.
ALTER TABLE tasks ADD COLUMN note_id TEXT;
