-- One issue may be linked to several tasks: the app warns, and no longer
-- refuses. 0001 left the dropped index unnamed; this is the name Postgres
-- gave it.
DROP INDEX IF EXISTS task_links_user_id_source_external_id_idx;
-- what the dropped index also served: finding an issue's links
CREATE INDEX IF NOT EXISTS task_links_user_id_source_external_id_idx
  ON task_links (user_id, source, external_id);
