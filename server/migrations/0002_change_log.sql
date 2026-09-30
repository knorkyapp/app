-- The spec's sync_change_log (docs/specs/2026-09-24-sync-backend-design.md,
-- "Conflict rules"), extended per the plan's decisions:
--   - `status` also allows `ignored` (a heartbeat-only patch, or a no-op) and
--     `cascade` (a descendant soft-deleted as a side effect of another op).
--   - `client_id` and `op_id` identify the PowerSync operation that produced
--     the row, so cascade rows can share the op that caused them.
--   - `UNIQUE (user_id, client_id, op_id, table_name, row_id)` dedupes a
--     re-sent chunk without colliding with the cascade rows a single op can
--     produce (one op, several rows, same op_id, different row_id).
CREATE TABLE IF NOT EXISTS sync_change_log (
  seq          BIGSERIAL PRIMARY KEY,
  user_id      TEXT NOT NULL,
  device_id    TEXT NOT NULL,
  client_id    TEXT NOT NULL,
  op_id        BIGINT NOT NULL,
  table_name   TEXT NOT NULL,
  row_id       TEXT NOT NULL,
  operation    TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('applied', 'rejected', 'ignored', 'cascade')),
  changed      JSONB NOT NULL,
  previous     JSONB,
  client_time  TIMESTAMPTZ,
  applied_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_id, op_id, table_name, row_id)
);
CREATE INDEX ON sync_change_log (user_id, table_name, row_id);
