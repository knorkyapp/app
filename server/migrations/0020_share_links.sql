-- The links a user sends a client: anyone with one sees that client's
-- read-only page (`GET /share`). One link per client. Only the SHA-256 of a
-- token answers a request; the token itself is sealed under
-- INTEGRATION_KEY_SECRET so its owner can copy the link again. Revoking
-- deletes the row. Not synced: not in the publication. DELETE /sync/data
-- deletes them with the data they show.
CREATE TABLE share_links (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  client_id      TEXT NOT NULL,
  token_hash     BYTEA NOT NULL UNIQUE,
  token_nonce    BYTEA NOT NULL,
  token_sealed   BYTEA NOT NULL,
  show_amounts   BOOLEAN NOT NULL DEFAULT FALSE,
  show_goals     BOOLEAN NOT NULL DEFAULT FALSE,
  -- The earliest month the page shows, YYYY-MM.
  start_month    TEXT NOT NULL,
  -- The IANA zone months are counted in: the owner's when they made the link.
  timezone       TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_viewed_at TIMESTAMPTZ,
  UNIQUE (user_id, client_id)
);
