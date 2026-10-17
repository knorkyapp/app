-- A task holds any number of issue links: an issue and the pull requests that
-- solve it, or two issues of one job. One issue still belongs to one task
-- (the unique index on user_id, source, external_id). 0001 left the dropped
-- index unnamed; this is the name Postgres gave it.
DROP INDEX IF EXISTS task_links_user_id_task_id_source_idx;
-- what the dropped index also served: finding a task's links
CREATE INDEX IF NOT EXISTS task_links_user_id_task_id_idx ON task_links (user_id, task_id);
