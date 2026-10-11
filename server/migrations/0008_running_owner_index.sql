-- Finds the running entries the API itself owns (timers an AI assistant
-- started; owner 'ai-assistant'), which the API banks every 15 s, without
-- scanning every entry.
CREATE INDEX IF NOT EXISTS time_entries_running_owner
  ON time_entries (owner_device_id)
  WHERE end_time IS NULL AND deleted_at IS NULL;
