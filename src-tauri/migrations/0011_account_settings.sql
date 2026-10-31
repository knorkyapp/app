-- Settings that belong to the account, not to one device, so the server and
-- every device agree on them (the AI assistant may start a break only when
-- breaks are on). One row per setting `name`; `value` is JSON. No unique key
-- on `name`: two devices offline can each write a row, and the newest counts.
CREATE TABLE IF NOT EXISTS account_settings (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  value        TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  _extra       TEXT
);
CREATE INDEX IF NOT EXISTS idx_account_settings_name ON account_settings(name);
