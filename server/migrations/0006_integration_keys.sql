-- A user's API key for an outside service (Linear first), for the web app:
-- a browser has no OS keychain, so the key is kept here and the service is
-- called through this API. Encrypted with AES-256-GCM under
-- INTEGRATION_KEY_SECRET; the user id is the associated data, so a sealed key
-- copied onto another user's row does not open. Not synced: not in the
-- publication, never sent back to any client.
CREATE TABLE integration_keys (
  user_id    TEXT NOT NULL,
  provider   TEXT NOT NULL,
  nonce      BYTEA NOT NULL,
  ciphertext BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, provider)
);
