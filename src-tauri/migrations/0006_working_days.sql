-- The month plan's working days, where the user changed one: a row says
-- whether that day ('YYYY-MM-DD', local) is a working day. A day without a row
-- is one if it falls Monday to Friday. No unique key on `day`: two devices
-- offline can each write a row for the same day, and the newest one counts.
CREATE TABLE IF NOT EXISTS working_days (
  id           TEXT PRIMARY KEY,
  day          TEXT NOT NULL,
  working      INTEGER NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  _extra       TEXT
);
CREATE INDEX IF NOT EXISTS idx_working_days_day ON working_days(day);
