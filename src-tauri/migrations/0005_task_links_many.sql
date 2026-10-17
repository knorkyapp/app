-- A task holds any number of issue links: an issue and the pull requests that
-- solve it, or two issues of one job. One issue still belongs to one task
-- (idx_task_links_external). A link made from now on takes the id
-- "task:source:external_id"; the ones made before keep "task:source".
DROP INDEX IF EXISTS idx_task_links_pair;
-- what the dropped index also served: finding a task's links
CREATE INDEX IF NOT EXISTS idx_task_links_task ON task_links(task_id);
