-- A read-only API key reads through /api/v1 but changes nothing: the REST
-- gate refuses every call that is not a GET. Keys made before this stay
-- full keys.
ALTER TABLE api_keys ADD COLUMN read_only BOOLEAN NOT NULL DEFAULT false;
