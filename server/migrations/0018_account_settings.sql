-- Settings that belong to the account, not to one device: one row per
-- setting `name`, its `value` as JSON. The server reads them too (a break
-- starts through the API or the AI assistant only when `breaks_enabled` is
-- true). No unique key on `name`: two devices offline can each write a row,
-- and the newest counts.
CREATE TABLE IF NOT EXISTS account_settings (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  value             TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT,
  user_id           TEXT NOT NULL,
  server_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON account_settings (user_id, name);

-- PowerSync replicates only the tables the publication names.
ALTER PUBLICATION powersync ADD TABLE account_settings;
