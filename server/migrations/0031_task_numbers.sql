-- Task numbers: every task gets a short number, counted per project from 1
-- (#1, #2, ...). The server hands them out, never a client: the trigger below
-- numbers every task written after this migration, whatever the write path
-- (upload, MCP, REST). A number is never given out twice in a project, not
-- even after its task is deleted, and nothing changes it later. Moving a
-- task to another project gives it the next number there.
ALTER TABLE tasks ADD COLUMN number BIGINT;

-- The last number given out in each project. Server only: not in the
-- publication, so it never syncs. `user_id` is the project's owner, so
-- deleting a user's data can delete their counters too.
CREATE TABLE task_number_counters (
  project_id  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  last_number BIGINT NOT NULL
);
CREATE INDEX ON task_number_counters (user_id);

-- Numbers the tasks that have none, in each project in creation order and
-- after the project's last number, and moves the counters on. Deleted tasks
-- are numbered too: they can be restored, and keep their number then.
-- Here it numbers every task that existed before this migration; it stays
-- so that the tests can run it on rows of their own. Run it only without
-- the trigger below (as here, before it exists): its UPDATE of `number`
-- would otherwise fire the trigger, which numbers in its own order.
CREATE FUNCTION backfill_task_numbers() RETURNS void
LANGUAGE sql AS $$
  WITH ordered AS (
    SELECT t.id,
           coalesce(c.last_number, 0)
             + row_number() OVER (PARTITION BY t.project_id ORDER BY t.created_at, t.id)
             AS number
      FROM tasks t
      LEFT JOIN task_number_counters c ON c.project_id = t.project_id
     WHERE t.number IS NULL
  )
  UPDATE tasks t SET number = ordered.number
    FROM ordered
   WHERE t.id = ordered.id;

  INSERT INTO task_number_counters (project_id, user_id, last_number)
  SELECT project_id, min(user_id), max(number)
    FROM tasks
   WHERE number IS NOT NULL
   GROUP BY project_id
  ON CONFLICT (project_id) DO UPDATE
    SET last_number = greatest(task_number_counters.last_number, EXCLUDED.last_number);
$$;

-- Backfill first, then the unique index, then the trigger: the trigger must
-- never renumber the tasks numbered here.
SELECT backfill_task_numbers();

CREATE UNIQUE INDEX tasks_project_number ON tasks (project_id, number);

CREATE FUNCTION assign_task_number() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  existing BIGINT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- An upsert of a task that is already here (a resync, a restore) keeps
    -- its number; if it moves the task, the UPDATE below numbers it anew.
    SELECT number INTO existing FROM tasks WHERE id = NEW.id;
    IF FOUND THEN
      NEW.number := existing;
      RETURN NEW;
    END IF;
  ELSIF NEW.project_id IS NOT DISTINCT FROM OLD.project_id AND OLD.number IS NOT NULL THEN
    NEW.number := OLD.number;
    RETURN NEW;
  END IF;

  -- The next number in the project. The counter row's lock makes concurrent
  -- inserts into one project wait for each other.
  INSERT INTO task_number_counters (project_id, user_id, last_number)
  VALUES (NEW.project_id, NEW.user_id, 1)
  ON CONFLICT (project_id) DO UPDATE SET last_number = task_number_counters.last_number + 1
  RETURNING last_number INTO NEW.number;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tasks_assign_number
  BEFORE INSERT OR UPDATE OF project_id, number ON tasks
  FOR EACH ROW EXECUTE FUNCTION assign_task_number();
