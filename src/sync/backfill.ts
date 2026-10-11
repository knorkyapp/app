import { getOptional, type SyncSql } from './sql'
import { EXTRA_COLUMN, SYNCED_TABLES, type SyncedTable, type TableColumns } from './tables'

/**
 * The first-sign-in back-fill: queue every row that already exists locally,
 * so a device with offline history uploads it once it signs in.
 *
 * The CRUD triggers only fire on writes made *after* they are installed — a
 * device that tracked time for months before ever signing in would otherwise
 * never upload any of it. The server treats a back-filled `PUT` specially: it
 * must not clobber a newer value the server already has, and `'backfill'`
 * metadata is the only way it can tell such a `PUT` from an ordinary one.
 * Triggers never set metadata; only this module does.
 *
 * Soft-deleted rows are queued too, on purpose: a tombstone is the only way
 * the server ever learns a row was deleted before this device signed in.
 *
 * Callers run these in one write transaction, so a failure partway leaves the
 * queue as it was.
 */

/** Every task's depth below a top-level task, or below a parent that is not
 *  on this device. Bounded, so a parent cycle cannot recurse for ever. */
const TASK_DEPTH = `WITH RECURSIVE task_depth(id, depth) AS (
    SELECT id, 0 FROM tasks
    WHERE parent_id IS NULL OR parent_id NOT IN (SELECT id FROM tasks)
    UNION ALL
    SELECT tasks.id, task_depth.depth + 1 FROM tasks
    JOIN task_depth ON tasks.parent_id = task_depth.id
    WHERE task_depth.depth < 1000
  )`

/** Shallowest first; a task in a cycle, which has no depth, goes last. */
const TASK_ORDER = `ORDER BY coalesce(
    (SELECT max(depth) FROM task_depth WHERE task_depth.id = tasks.id),
    1000000
  ), rowid`

/**
 * Queues `table`'s rows — all of them, or those whose id is in `ids`. Tasks go
 * parents first: a subtask may have been moved under a task created after it,
 * and the server refuses a row whose parent it does not have yet.
 */
async function queueTable(
  db: SyncSql,
  columns: TableColumns,
  table: SyncedTable,
  ids: string[] | null,
): Promise<number> {
  // Every name comes from SYNCED_TABLES and schema.sql, never user input;
  // every value goes through `json_object`, read by SQLite itself.
  const pairs = (columns.get(table) ?? [])
    .filter((c) => c.name !== 'id' && c.name !== EXTRA_COLUMN)
    .map((c) => `'${c.name}', ${c.name}`)
    .join(', ')
  const only = ids ? 'WHERE id IN (SELECT value FROM json_each(?))' : ''
  const [withClause, order] = table === 'tasks' ? [TASK_DEPTH, TASK_ORDER] : ['', '']
  const sql = `${withClause}
    INSERT INTO powersync_crud (op, id, type, data, metadata)
    SELECT 'PUT', id, '${table}', json_object(${pairs}), 'backfill'
    FROM ${table} ${only} ${order}`
  try {
    const result = await db.execute(sql, ids ? [JSON.stringify(ids)] : [])
    return result.rowsAffected ?? 0
  } catch (err) {
    throw new Error(
      `queuing the back-fill for ${table}: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

/**
 * Queue one `PUT`, tagged `'backfill'`, for every row in every synced table,
 * parents before children. Returns the number of rows queued.
 */
export async function queueBackfill(db: SyncSql, columns: TableColumns): Promise<number> {
  let queued = 0
  for (const table of SYNCED_TABLES) queued += await queueTable(db, columns, table, null)
  return queued
}

/**
 * The same, for just these rows, `[table, id]` — skipping any that no longer
 * exist. For a resync that had to drop the upload queue: an insert still
 * waiting there never reached the server, so it is queued again this way.
 */
export async function queueBackfillRows(
  db: SyncSql,
  columns: TableColumns,
  rows: ReadonlyArray<readonly [string, string]>,
): Promise<number> {
  let queued = 0
  for (const table of SYNCED_TABLES) {
    const ids = rows.filter(([t]) => t === table).map(([, id]) => id)
    if (ids.length > 0) queued += await queueTable(db, columns, table, ids)
  }
  return queued
}

/** The names `ensureDefault` (`src/stores/workspaces.ts`) gives the workspace
 *  it seeds on every fresh install before anything else runs: `workspace.defaultName`
 *  in each language. Kept by hand, here and in `src-tauri/src/sync/backfill.rs`;
 *  a test fails when a translation is missing from this list. */
export const DEFAULT_WORKSPACE_NAMES = ['My Workspace', 'Mein Arbeitsbereich'] as const

/**
 * How many synced rows the local database holds — what a first sign-in uses
 * to decide whether to ask how to merge local data with the account's.
 *
 * A brand-new install is not really empty: `ensureDefault` seeds one
 * workspace before anything else runs. A total of one that is exactly that
 * seed — same name, no rate, never edited — counts as nothing; renamed, or
 * given a rate, it is the user's data.
 */
export async function localRowCount(db: SyncSql): Promise<number> {
  let total = 0
  for (const table of SYNCED_TABLES) {
    const row = await getOptional<{ n: number }>(db, `SELECT count(*) AS n FROM ${table}`)
    total += row?.n ?? 0
  }
  if (total === 1) {
    const seed = await getOptional(
      db,
      `SELECT 1 FROM workspaces
       WHERE name IN (${DEFAULT_WORKSPACE_NAMES.map(() => '?').join(', ')})
         AND updated_at = created_at AND hourly_rate_cents IS NULL`,
      [...DEFAULT_WORKSPACE_NAMES],
    )
    if (seed) return 0
  }
  return total
}
