/**
 * The tables that sync, and what the sync code needs to know about them.
 * Shared by every platform's sync stack.
 */

/** Every table that syncs, parents before children. Order matters to the back-fill. */
export const SYNCED_TABLES = [
  'workspaces',
  'clients',
  'client_goals',
  'projects',
  'tasks',
  'time_entries',
  'task_links',
  'tags',
  'task_tags',
  'task_fields',
  'task_field_values',
  'saved_views',
  'invoice_exports',
  'breaks',
  'working_days',
  'agent_work',
  'account_settings',
  'dashboard_widgets',
  'notes',
] as const

export type SyncedTable = (typeof SYNCED_TABLES)[number]

export const isSyncedTable = (name: string): name is SyncedTable =>
  (SYNCED_TABLES as readonly string[]).includes(name)

/**
 * The local-only column holding, as JSON, server columns this build does not
 * know. Never uploaded, never diffed, never shown.
 */
export const EXTRA_COLUMN = '_extra'

/**
 * `[table, foreign-key column, parent table]` for every foreign key between
 * synced tables in `src/storage/schema.sql`.
 */
export const FOREIGN_KEYS: ReadonlyArray<readonly [SyncedTable, string, SyncedTable]> = [
  ['clients', 'workspace_id', 'workspaces'],
  ['client_goals', 'client_id', 'clients'],
  ['projects', 'workspace_id', 'workspaces'],
  ['projects', 'client_id', 'clients'],
  ['tasks', 'project_id', 'projects'],
  ['tasks', 'parent_id', 'tasks'],
  ['time_entries', 'task_id', 'tasks'],
  ['task_links', 'task_id', 'tasks'],
  ['tags', 'workspace_id', 'workspaces'],
  ['task_tags', 'task_id', 'tasks'],
  ['task_tags', 'tag_id', 'tags'],
  ['task_fields', 'workspace_id', 'workspaces'],
  ['task_fields', 'client_id', 'clients'],
  ['task_fields', 'project_id', 'projects'],
  ['task_field_values', 'task_id', 'tasks'],
  ['task_field_values', 'field_id', 'task_fields'],
  ['saved_views', 'workspace_id', 'workspaces'],
  ['invoice_exports', 'client_id', 'clients'],
  ['agent_work', 'task_id', 'tasks'],
  ['agent_work', 'project_id', 'projects'],
  ['notes', 'workspace_id', 'workspaces'],
  ['notes', 'client_id', 'clients'],
  ['notes', 'project_id', 'projects'],
]

/** One column of a synced table, as `pragma_table_info` reports it. */
export interface ColumnInfo {
  name: string
  /** The `DEFAULT` expression as written in schema.sql, if any. */
  default: string | null
}

/** Every synced table's columns, in schema order, including `id` and `_extra`. */
export type TableColumns = ReadonlyMap<SyncedTable, readonly ColumnInfo[]>

/** What reading the columns needs: a query. */
export interface ColumnReader {
  getAll<T>(sql: string, params?: unknown[]): Promise<T[]>
}

/**
 * The columns of every synced table, read from a database that has
 * `schema.sql` applied — so adding a column there cannot leave sync behind.
 */
export async function readColumns(db: ColumnReader): Promise<TableColumns> {
  return columnsOf(db, false)
}

/**
 * The columns of the synced tables a database has, skipping any it lacks: a
 * database built by an older release, before that table existed.
 */
export async function readExistingColumns(db: ColumnReader): Promise<TableColumns> {
  return columnsOf(db, true)
}

async function columnsOf(db: ColumnReader, skipMissing: boolean): Promise<TableColumns> {
  const columns = new Map<SyncedTable, ColumnInfo[]>()
  for (const table of SYNCED_TABLES) {
    const rows = await db.getAll<{ name: string; dflt_value: string | null }>(
      'SELECT name, dflt_value FROM pragma_table_info(?) ORDER BY cid',
      [table],
    )
    if (rows.length === 0) {
      if (skipMissing) continue
      throw new Error(`the local database has no ${table} table`)
    }
    columns.set(
      table,
      rows.map((r) => ({ name: r.name, default: r.dflt_value })),
    )
  }
  return columns
}

/** The columns a server row fills: all but `id` and `_extra`. */
export function syncedColumns(columns: TableColumns, table: SyncedTable): ColumnInfo[] {
  const all = columns.get(table)
  if (!all) throw new Error(`${table} is not a synced table`)
  return all.filter((c) => c.name !== 'id' && c.name !== EXTRA_COLUMN)
}
