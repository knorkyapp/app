-- A working day's own time in the month plan, in minutes: how long the user
-- wants to work that day; NULL: the plan spreads the month's goal over the
-- day like over any other working day. Rebuilt rather than altered so the
-- column sits before `_extra`, as in schema.sql; a value an older build
-- received from sync waited in `_extra` and is moved into its column. (DROP
-- TABLE fires no triggers, so nothing is queued for upload; sync reinstalls
-- its triggers at the next start.)
CREATE TABLE working_days_new (
  id           TEXT PRIMARY KEY,
  day          TEXT NOT NULL,
  working      INTEGER NOT NULL,
  minutes      INTEGER,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  _extra       TEXT
);
INSERT INTO working_days_new
    (id, day, working, minutes, created_at, updated_at, deleted_at, _extra)
  SELECT id, day, working,
         CASE WHEN json_valid(_extra) THEN json_extract(_extra, '$.minutes') END,
         created_at, updated_at, deleted_at,
         CASE
           WHEN json_valid(_extra) THEN nullif(json_remove(_extra, '$.minutes'), '{}')
           ELSE _extra
         END
  FROM working_days;
DROP TABLE working_days;
ALTER TABLE working_days_new RENAME TO working_days;
CREATE INDEX IF NOT EXISTS idx_working_days_day ON working_days(day);
