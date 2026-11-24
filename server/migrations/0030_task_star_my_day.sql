-- Important and My Day: `starred` marks a task or to-do as important (0 or
-- 1); `my_day` is the day it was picked for My Day, as YYYY-MM-DD in the
-- user's own calendar, or none. A day before today means it was picked then
-- and is not on today's My Day any more.
ALTER TABLE tasks ADD COLUMN starred BIGINT NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN my_day TEXT;
