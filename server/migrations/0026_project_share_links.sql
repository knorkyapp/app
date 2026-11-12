-- Share links to one project, for a guest: whoever has the link sees the
-- project's to-dos, adds new ones and ticks them done, without an account.
-- Each link names its guest; the server writes the guest's tasks as the
-- owner's, and puts the guest's name into the project's task field
-- `field_id` (a "Guest" field the server made with the first link).
--
-- The token rules of `share_links` (0021) hold: only the SHA-256 of a token
-- answers a request, the token is sealed under INTEGRATION_KEY_SECRET so its
-- owner can copy the link again, revoking deletes the row, the table is not
-- synced, and DELETE /sync/data deletes it.
CREATE TABLE project_share_links (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  project_id     TEXT NOT NULL,
  -- Who the link is for: shown to the owner, and written on the guest's tasks.
  guest_name     TEXT NOT NULL,
  -- The task field the guest's name goes into; the field may since be gone.
  field_id       TEXT NOT NULL,
  token_hash     BYTEA NOT NULL UNIQUE,
  token_nonce    BYTEA NOT NULL,
  token_sealed   BYTEA NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_viewed_at TIMESTAMPTZ
);

CREATE INDEX project_share_links_by_project ON project_share_links (user_id, project_id);
