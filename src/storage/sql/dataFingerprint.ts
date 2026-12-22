/**
 * A short summary of each synced table that changes whenever a row does —
 * except when a running timer's heartbeat banks it.
 *
 * Why: while a timer runs, its device writes `duration_ms`, `heartbeat_at`
 * and `updated_at` of the running entry every 15 seconds. Each write reaches
 * every signed-in device as a sync checkpoint, and each checkpoint used to
 * reload every store. The sync store compares this summary before and after a
 * checkpoint and reloads what shows a table that moved: none means the checkpoint carried nothing but heartbeats, and
 * the timer store's own re-read of the running set is enough.
 *
 * How, per table, in one read:
 * - A table with `updated_at`: the row count and the sum of `updated_at` in
 *   epoch ms. Every write sets `updated_at` to its own clock's "now", so an
 *   edit, a soft delete or a rolled-back change moves the sum, whatever the
 *   other devices' clocks say. A hard delete moves the count.
 * - `time_entries`: the same, over finished entries only. A running entry
 *   contributes its columns instead, all but the three the heartbeat writes,
 *   so a heartbeat moves nothing and any other edit does. There are only ever
 *   a few running entries.
 * - `task_links` and `task_tags` have no `updated_at`: every column of every
 *   row. Both stay small.
 */

import { SYNCED_TABLES, type SyncedTable } from '@/sync/tables'
import type { DataFingerprint } from '../Repository'
import type { SqlContext } from './common'

/** `updated_at` as epoch milliseconds, an INTEGER so the sum is exact. */
const UPDATED_MS = `CAST(round((julianday(updated_at) - 2440587.5) * 86400000) AS INTEGER)`

/** The tables summed by `updated_at`. */
export const STAMPED_TABLES = [
  'workspaces',
  'clients',
  'client_goals',
  'projects',
  'tasks',
  'tags',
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

/** The columns a running entry's heartbeat writes. */
export const HEARTBEAT_COLUMNS = ['duration_ms', 'heartbeat_at', 'updated_at']

/** Running entries' columns, without the heartbeat's. */
export const RUNNING_ENTRY_COLUMNS = [
  'id',
  'task_id',
  'note',
  'start_time',
  'end_time',
  'created_at',
  'deleted_at',
  'owner_device_id',
  '_extra',
]

export const TASK_LINK_COLUMNS = [
  'id',
  'task_id',
  'source',
  'external_id',
  'identifier',
  'url',
  'linked_at',
  'status',
  'status_name',
  '_extra',
]

export const TASK_TAG_COLUMNS = ['id', 'task_id', 'tag_id', '_extra']

/** Every listed column of the matching rows, in id order, as one string. */
function rowsText(table: string, columns: readonly string[], where = '1'): string {
  const row = columns.map((c) => `quote(${c})`).join(` || ',' || `)
  return `(SELECT group_concat(r, ';') FROM (SELECT ${row} AS r FROM ${table} WHERE ${where} ORDER BY id))`
}

function stamped(table: string, where = '1'): string {
  return `SELECT '${table}' AS t, (SELECT count(*) FROM ${table}) AS n,
    (SELECT coalesce(sum(${UPDATED_MS}), 0) FROM ${table} WHERE ${where}) AS v`
}

function listed(table: string, columns: readonly string[]): string {
  return `SELECT '${table}' AS t, (SELECT count(*) FROM ${table}) AS n, ${rowsText(table, columns)} AS v`
}

const FINGERPRINT_SQL = [
  ...STAMPED_TABLES.map((t) => stamped(t)),
  stamped('time_entries', 'end_time IS NOT NULL'),
  `SELECT 'running' AS t, NULL AS n, ${rowsText('time_entries', RUNNING_ENTRY_COLUMNS, 'end_time IS NULL')} AS v`,
  listed('task_links', TASK_LINK_COLUMNS),
  listed('task_tags', TASK_TAG_COLUMNS),
].join('\nUNION ALL\n')

/** The summary, one text to compare per table. See the module comment. */
export async function dataFingerprint(ctx: SqlContext): Promise<DataFingerprint> {
  const rows = await ctx.db.all(FINGERPRINT_SQL)
  const text = new Map(rows.map((r) => [r.t, `${r.n ?? ''}:${r.v ?? ''}`]))
  return Object.fromEntries(
    SYNCED_TABLES.map((table) => [
      table,
      // two of the rows are about entries: the finished ones, and those running
      table === 'time_entries'
        ? `${text.get(table)}|${text.get('running')}`
        : (text.get(table) ?? ''),
    ]),
  ) as DataFingerprint
}

/** The tables whose rows differ between two summaries. */
export function changedTables(before: DataFingerprint, after: DataFingerprint): Set<SyncedTable> {
  return new Set(SYNCED_TABLES.filter((table) => before[table] !== after[table]))
}
