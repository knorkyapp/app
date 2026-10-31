-- What coding agents (Claude Code, Codex, ...) worked and spent, one row per
-- agent, day, task and session. The server writes it; the apps only read it.
-- Never the person's working time: nothing that totals time_entries reads
-- this. `id` is built by the server (`aw:{agent}:{day}:{task_id or -}:{session_id}`).
-- `day` is 'YYYY-MM-DD'; `work_ms` is the agent's busy time, not wall time.
CREATE TABLE IF NOT EXISTS agent_work (
  id                 TEXT PRIMARY KEY,
  agent              TEXT NOT NULL,
  session_id         TEXT NOT NULL,
  day                TEXT NOT NULL,
  task_id            TEXT REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED,
  project_id         TEXT REFERENCES projects(id) DEFERRABLE INITIALLY DEFERRED,
  model              TEXT NOT NULL DEFAULT '',
  started_at         TEXT NOT NULL,
  last_at            TEXT NOT NULL,
  work_ms            INTEGER NOT NULL DEFAULT 0,
  turns              INTEGER NOT NULL DEFAULT 0,
  input_tokens       INTEGER NOT NULL DEFAULT 0,
  output_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  deleted_at         TEXT,
  _extra             TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_work_day ON agent_work(day);
CREATE INDEX IF NOT EXISTS idx_agent_work_task ON agent_work(task_id);
