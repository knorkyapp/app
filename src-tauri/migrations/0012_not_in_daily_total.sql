-- A workspace whose work stays out of the title bar's day total.
-- Added rather than rebuilt, so the column follows `_extra` (as in schema.sql):
-- rebuilding `workspaces` would drop a table others point at while foreign keys
-- are on. A value an older build received from sync waited in `_extra` and is
-- moved into its column.
ALTER TABLE workspaces ADD COLUMN not_in_daily_total INTEGER NOT NULL DEFAULT 0;
UPDATE workspaces
   SET not_in_daily_total = coalesce(json_extract(_extra, '$.not_in_daily_total'), 0),
       _extra = nullif(json_remove(_extra, '$.not_in_daily_total'), '{}')
 WHERE json_valid(_extra);
