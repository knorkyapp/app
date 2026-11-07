-- Share links become several per client, each with a label and the sections
-- its page shows. Links made before this are dropped, not converted: none
-- were in use. The other rules of 0020 hold: only the SHA-256 of a token
-- answers a request, the token is sealed under INTEGRATION_KEY_SECRET so its
-- owner can copy the link again, revoking deletes the row, the table is not
-- synced, and DELETE /sync/data deletes it.
DROP TABLE share_links;

CREATE TABLE share_links (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  client_id      TEXT NOT NULL,
  -- What the owner calls the link; never shown on the page.
  label          TEXT NOT NULL,
  token_hash     BYTEA NOT NULL UNIQUE,
  token_nonce    BYTEA NOT NULL,
  token_sealed   BYTEA NOT NULL,
  -- What the page shows: 'working', 'month', 'goals'. At least one.
  sections       TEXT[] NOT NULL CHECK (cardinality(sections) > 0),
  -- Amounts in the month section.
  show_amounts   BOOLEAN NOT NULL DEFAULT FALSE,
  -- The earliest month the page shows, YYYY-MM.
  start_month    TEXT NOT NULL,
  -- The IANA zone months are counted in: the owner's when they made the link.
  timezone       TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_viewed_at TIMESTAMPTZ
);

CREATE INDEX share_links_by_client ON share_links (user_id, client_id);
