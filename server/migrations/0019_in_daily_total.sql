-- Whether a workspace's work counts in the title bar's day total.
-- 1: it counts. Only the app reads it; every report and invoice ignores it.
ALTER TABLE workspaces ADD COLUMN in_daily_total BIGINT NOT NULL DEFAULT 1;
