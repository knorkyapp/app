-- Until when a coding agent counts as working on the row's task right now.
-- Set ahead by a report sent during a turn, cleared by the one that ends it;
-- the time limit ends it for an agent that stopped without saying so.
ALTER TABLE agent_work ADD COLUMN working_until TEXT;
