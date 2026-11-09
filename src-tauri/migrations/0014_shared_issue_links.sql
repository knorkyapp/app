-- One issue may be linked to several tasks: the app warns, and no longer
-- refuses. The index stays, without UNIQUE, for finding an issue's links.
DROP INDEX IF EXISTS idx_task_links_external;
CREATE INDEX IF NOT EXISTS idx_task_links_external ON task_links(source, external_id);
