/**
 * Every row of every table that holds the user's data, as stored: the
 * complete backup's payload, and what a restore writes back.
 *
 * Generic over the tables' columns, which are read from the database itself
 * (`pragma_table_info`), so a column added by a later migration is backed up
 * and restored without a change here. Only `SELECT`, `INSERT` and `DELETE`
 * are used, and the pragmas are read through their table-valued functions:
 * the desktop's SQL bridge runs nothing else.
 */

import { TRIGGER_PREFIX } from '@/sync/triggerPrefix'
import type { SqlRow, SqlTx, SqlValue } from './executor'
import type { SqlContext } from './common'

/** The user's tables, parents before children. */
export const DUMP_TABLES = [
  'workspaces',
  'clients',
  'client_goals',
  'tags',
  'task_fields',
  'projects',
  'tasks',
  'task_tags',
  'task_field_values',
  'task_links',
  'time_entries',
  'breaks',
  'saved_views',
  'invoice_exports',
  'working_days',
  'agent_work',
  'account_settings',
  'dashboard_widgets',
  'notes',
] as const

export type DumpTable = (typeof DUMP_TABLES)[number]

/** A value as a table dump carries it. SQLite stores booleans as 0/1. */
export type DumpValue = string | number | null

/** One table: its column names once, then each row's values in that order. */
export interface TableData {
  columns: string[]
  rows: DumpValue[][]
}

export type TableDump = Record<DumpTable, TableData>

/** How many rows a restore wrote, per table. */
export type RestoreCounts = Record<DumpTable, number>

/** The start of a restore's refusal while sync is on. The settings page matches on it. */
export const SYNC_ACTIVE_RESTORE =
  'SYNC_ACTIVE: sign out before restoring a backup — while signed in, it would replace the data on every device'

/** The start of a restore's refusal for a backup with columns this version does not have. */
export const NEWER_BACKUP = 'NEWER_BACKUP'

/** The start of a restore's refusal for rows whose references do not resolve. */
export const BROKEN_REFERENCES = 'BROKEN_REFERENCES'

/** The start of the refusal where there is no database to back up (the web demo). */
export const BACKUP_UNAVAILABLE = 'BACKUP_UNAVAILABLE: complete backups need a stored database'

/**
 * Columns a restore leaves out, so they take their default (null): the
 * server's, per account. A task's number is given by the account it syncs
 * with; one restored from a backup could later change.
 */
const NOT_RESTORED: Partial<Record<DumpTable, readonly string[]>> = { tasks: ['number'] }

/** `data` without the columns a restore leaves out of `table`. */
function restorable(table: DumpTable, data: TableData): TableData {
  const skip = NOT_RESTORED[table] ?? []
  const keep = data.columns.map((c, i) => (skip.includes(c) ? -1 : i)).filter((i) => i >= 0)
  if (keep.length === data.columns.length) return data
  return {
    columns: keep.map((i) => data.columns[i]),
    rows: data.rows.map((row) => keep.map((i) => row[i])),
  }
}

/** SQLite's own limit on `?` per statement is 999 in older builds. */
const MAX_PARAMS = 900

/** A table name for SQL. Only the fixed names above ever get here. */
const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`

async function columnsOf(tx: Pick<SqlTx, 'all'>, table: DumpTable): Promise<string[]> {
  const rows = await tx.all('SELECT name FROM pragma_table_info(?) ORDER BY cid', [table])
  return rows.map((r) => String(r.name))
}

const asDumpValue = (v: SqlValue): DumpValue => (typeof v === 'boolean' ? (v ? 1 : 0) : v)

/** Every row of every user table, read in one transaction so they agree. */
export async function dumpTables(ctx: SqlContext): Promise<TableDump> {
  return ctx.db.transaction(async (tx) => {
    const dump = {} as TableDump
    for (const table of DUMP_TABLES) {
      const columns = await columnsOf(tx, table)
      const list = columns.map(quoted).join(', ')
      const rows = await tx.all(`SELECT ${list} FROM ${quoted(table)} ORDER BY rowid`)
      dump[table] = {
        columns,
        rows: rows.map((row: SqlRow) => columns.map((c) => asDumpValue(row[c] ?? null))),
      }
    }
    return dump
  })
}

/**
 * Replaces every row of every user table with `dump`, in one transaction: it
 * all lands, or nothing changes.
 *
 * Refused while sync's triggers are installed (the deletes and inserts would
 * be uploaded to every device), for a column this database does not have (a
 * backup from a newer version), and for rows whose references do not resolve
 * (checked before the commit, so the transaction rolls back cleanly instead of
 * failing at `COMMIT`). A column the backup lacks takes its default: columns
 * added later are nullable or have one. Task numbers are left out
 * (`NOT_RESTORED`): the server gives them again once the rows are uploaded.
 */
export async function restoreTables(ctx: SqlContext, dump: TableDump): Promise<RestoreCounts> {
  return ctx.db.transaction(async (tx) => {
    await refuseWhileSyncing(tx)
    await checkColumns(tx, dump)
    // Children before parents: `invoice_exports` and others reference without
    // ON DELETE CASCADE.
    for (const table of [...DUMP_TABLES].reverse()) await tx.run(`DELETE FROM ${quoted(table)}`)
    const counts = {} as RestoreCounts
    for (const table of DUMP_TABLES) {
      const data = restorable(table, dump[table])
      counts[table] = await insertRows(tx, table, data.columns, data.rows)
    }
    await refuseBrokenReferences(tx)
    return counts
  })
}

async function refuseWhileSyncing(tx: SqlTx): Promise<void> {
  const triggers = await tx.all(
    "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE ? ESCAPE '\\' LIMIT 1",
    [`${TRIGGER_PREFIX.replaceAll('_', '\\_')}%`],
  )
  if (triggers.length > 0) throw new Error(SYNC_ACTIVE_RESTORE)
}

/** The dump's columns per table, after checking this database has each one. */
async function checkColumns(tx: SqlTx, dump: TableDump): Promise<Record<DumpTable, string[]>> {
  const out = {} as Record<DumpTable, string[]>
  for (const table of DUMP_TABLES) {
    const known = new Set(await columnsOf(tx, table))
    const unknown = dump[table].columns.filter((c) => !known.has(c))
    if (unknown.length > 0) {
      throw new Error(
        `${NEWER_BACKUP}: ${table} has columns this version does not know: ${unknown.join(', ')}`,
      )
    }
    out[table] = dump[table].columns
  }
  return out
}

/** Multi-row inserts, as many rows per statement as the parameter limit allows. */
async function insertRows(
  tx: SqlTx,
  table: DumpTable,
  columns: string[],
  rows: DumpValue[][],
): Promise<number> {
  if (rows.length === 0) return 0
  const perRow = `(${columns.map(() => '?').join(', ')})`
  const chunk = Math.max(1, Math.floor(MAX_PARAMS / columns.length))
  const head = `INSERT INTO ${quoted(table)} (${columns.map(quoted).join(', ')}) VALUES `
  for (let i = 0; i < rows.length; i += chunk) {
    const slice = rows.slice(i, i + chunk)
    await tx.run(head + slice.map(() => perRow).join(', '), slice.flat())
  }
  return rows.length
}

async function refuseBrokenReferences(tx: SqlTx): Promise<void> {
  const broken = await tx.all('SELECT "table", parent FROM pragma_foreign_key_check LIMIT 5')
  if (broken.length === 0) return
  const where = broken.map((r) => `${String(r.table)} → ${String(r.parent)}`).join(', ')
  throw new Error(`${BROKEN_REFERENCES}: the backup's rows do not fit together (${where})`)
}
