-- An account's capabilities: what it may do and how much it may hold, set
-- from outside through PUT /internal/accounts/{sub}/capabilities. An account
-- without a row gets the server's default (DEFAULT_CAPABILITIES). Not
-- synced: not in the publication, never sent to PowerSync.
CREATE TABLE account_capabilities (
  user_id      TEXT PRIMARY KEY,
  capabilities JSONB NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
