-- The tracker's state of a linked issue, as the app last read it: `status`
-- its category, `status_name` the tracker's own name. Mirrors the app's
-- migration 0004_task_link_status.
ALTER TABLE task_links
  ADD COLUMN status TEXT,
  ADD COLUMN status_name TEXT;
