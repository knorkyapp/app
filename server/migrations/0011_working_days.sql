-- The month plan's working days, where the user changed one: a row says
-- whether that day ('YYYY-MM-DD', local) is a working day. No parent: the
-- days belong to the person, one calendar for all clients. No unique key on
-- `day`: two devices offline can each write a row for the same day, and the
-- app counts the newest.
CREATE TABLE IF NOT EXISTS working_days (
  id                TEXT PRIMARY KEY,
  day               TEXT NOT NULL,
  working           BIGINT NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON working_days (user_id);

-- PowerSync replicates only the tables the publication names.
ALTER PUBLICATION powersync ADD TABLE working_days;
