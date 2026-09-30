-- Names the eleven synced tables explicitly. Not FOR ALL TABLES, or
-- sync_change_log rides the replication stream too and PowerSync sees writes
-- it was never meant to see.
CREATE PUBLICATION powersync FOR TABLE
  workspaces,
  clients,
  client_goals,
  projects,
  tasks,
  time_entries,
  task_links,
  tags,
  task_tags,
  saved_views,
  invoice_exports;
