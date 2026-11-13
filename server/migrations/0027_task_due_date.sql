-- Due dates: the day a task or to-do is due, as YYYY-MM-DD in the user's own
-- calendar (no time of day, no time zone); none when it has no date.
ALTER TABLE tasks ADD COLUMN due_date TEXT;
