-- An issue link may arrive before its readable identifier and its URL are
-- known: imported from a backup that keeps only the tracker's own issue id,
-- filled in once the tracker is connected. Mirrors the app's migration
-- 0002_task_link_details_optional.
ALTER TABLE task_links
  ALTER COLUMN identifier DROP NOT NULL,
  ALTER COLUMN url DROP NOT NULL;
