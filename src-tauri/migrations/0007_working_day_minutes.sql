-- A working day's own time in the month plan, in minutes: how long the user
-- wants to work that day. NULL: the plan spreads the month's goal over the
-- day like over any other working day.
ALTER TABLE working_days ADD COLUMN minutes INTEGER;
