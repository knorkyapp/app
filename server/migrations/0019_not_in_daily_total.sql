-- A workspace whose work stays out of the title bar's day total.
-- 0: it counts. Only the app reads it; every report and invoice ignores it.
ALTER TABLE workspaces ADD COLUMN not_in_daily_total BIGINT NOT NULL DEFAULT 0;
