-- A task field can belong to a client or a project instead of to its whole
-- workspace. Both empty: the workspace's field, shown on every task in it,
-- as before. `client_id` set: shown on the tasks of that client's projects.
-- `project_id` set: shown on that project's tasks only. `workspace_id` stays
-- set on every field, so a field always knows its workspace.
ALTER TABLE task_fields ADD COLUMN client_id TEXT;
ALTER TABLE task_fields ADD COLUMN project_id TEXT;
