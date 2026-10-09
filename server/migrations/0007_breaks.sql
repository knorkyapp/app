-- Breaks: time tracked as not working, apart from time_entries so no sum of
-- work time can include them. No parent: a break belongs to the person.
-- Every column an older app might leave out has a default.
CREATE TABLE IF NOT EXISTS breaks (
  id                TEXT PRIMARY KEY,
  start_time        TEXT NOT NULL,
  end_time          TEXT,
  note              TEXT NOT NULL DEFAULT '',
  owner_device_id   TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON breaks (user_id);

-- PowerSync replicates only the tables the publication names.
ALTER PUBLICATION powersync ADD TABLE breaks;
