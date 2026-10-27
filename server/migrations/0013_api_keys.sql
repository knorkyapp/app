-- The keys scripts call /api/v1 with. Only the SHA-256 of a key is kept; the
-- key itself is shown to the user once. `prefix` (the first 8 characters
-- after `kny_`) lets the user recognise a key in the list. Revoking deletes
-- the row. Not synced: not in the publication, and DELETE /sync/data keeps
-- them, as it keeps the integration keys.
CREATE TABLE api_keys (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  key_hash     BYTEA NOT NULL UNIQUE,
  prefix       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ
);

CREATE INDEX api_keys_user_id ON api_keys (user_id);
