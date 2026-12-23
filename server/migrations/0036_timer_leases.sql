-- Timers whose starter says, every few minutes, that it is still there: a
-- Claude Code session, through its plugin. When it falls silent, the server
-- ends the timer where it was last heard (src/ops/leases.rs). A timer without
-- a row here runs until someone stops it.
--
-- Server-only, not in the publication: no device needs it.
CREATE TABLE timer_leases (
  user_id     TEXT NOT NULL,
  entry_id    TEXT NOT NULL,
  -- when the starter was last heard, and the time credited until then
  seen_at     TIMESTAMPTZ NOT NULL,
  duration_ms BIGINT NOT NULL,
  PRIMARY KEY (user_id, entry_id)
);
