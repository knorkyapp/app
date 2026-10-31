-- What coding agents (Claude Code, Codex, ...) did: their working time and
-- token use, one row per agent session, day and task. Only the server writes
-- it (its `record_agent_work` operation); the apps read it. It is not the
-- person's working time and no total of theirs reads it.
-- A row's id is `aw:{agent}:{day}:{task_id or "-"}:{session_id}`, so a report
-- sent twice updates one row. `task_id` and `project_id` are empty for work
-- that belongs to no task.
CREATE TABLE IF NOT EXISTS agent_work (
  id                 TEXT PRIMARY KEY,
  agent              TEXT NOT NULL,
  session_id         TEXT NOT NULL,
  day                TEXT NOT NULL,
  task_id            TEXT,
  project_id         TEXT,
  model              TEXT NOT NULL DEFAULT '',
  started_at         TEXT NOT NULL,
  last_at            TEXT NOT NULL,
  work_ms            BIGINT NOT NULL DEFAULT 0,
  turns              BIGINT NOT NULL DEFAULT 0,
  input_tokens       BIGINT NOT NULL DEFAULT 0,
  output_tokens      BIGINT NOT NULL DEFAULT 0,
  cache_read_tokens  BIGINT NOT NULL DEFAULT 0,
  cache_write_tokens BIGINT NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  deleted_at         TEXT,
  user_id            TEXT NOT NULL,
  server_updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON agent_work (user_id);

-- PowerSync replicates only the tables the publication names.
ALTER PUBLICATION powersync ADD TABLE agent_work;
