-- Task types: a task is either `timed` (it tracks time) or `todo` (it does
-- not). A project's `default_task_type` is what a new task in it starts as.
-- The type is fixed when the task is created. A value this version does not
-- know counts as not tracking time.
ALTER TABLE projects ADD COLUMN default_task_type TEXT NOT NULL DEFAULT 'timed';
ALTER TABLE tasks ADD COLUMN task_type TEXT NOT NULL DEFAULT 'timed';
