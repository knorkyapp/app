-- A task field belongs to its workspace, to one client or to one project:
-- never to a client and a project at once. The app refuses that already;
-- this makes every writer (sync upload, MCP, REST) refuse it too.
ALTER TABLE task_fields
  ADD CONSTRAINT task_fields_one_place CHECK (client_id IS NULL OR project_id IS NULL);
