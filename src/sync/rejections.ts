import type { CrudEntry } from '@powersync/common'
import {
  EXTRA_COLUMN,
  FOREIGN_KEYS,
  isSyncedTable,
  type SyncedTable,
  type TableColumns,
} from './tables'
import { getOptional, nowIso, type SyncSql } from './sql'

/**
 * The local record of changes the server refused for good.
 *
 * Once a batch is completed, the next checkpoint makes this device agree with
 * the server: a refused insert is deleted, a refused edit rolled back (see
 * "Rejected changes" in docs/sync.md). A row in `sync_rejections` is then the
 * only copy of what was lost — the operation's own data, and a snapshot of
 * the whole local row taken *before* the batch was completed, because
 * afterwards the row no longer holds those values.
 *
 * `sync_rejections` is not a synced table: no CRUD triggers, so recording a
 * rejection never queues an upload.
 */

/** One refused change, as the UI lists it. */
export interface Rejection {
  id: number
  tableName: string
  rowId: string
  op: string
  /** The operation's columns, JSON. */
  data: string | null
  /** The row as this device had it when the rejection arrived, JSON; `null`
   *  when the row no longer existed locally (a refused delete, say). */
  localRow: string | null
  code: number
  reason: string
  rejectedAt: string
  dismissedAt: string | null
}

/** One refused entry: what the server answered for it. */
export interface Refusal {
  entry: CrudEntry
  code: number
  reason: string
}

/** The code the API refuses an op with when another row holds its unique key. */
export const CONFLICT = 409

/** Why a refused insert's local descendant is recorded. */
export const PARENT_REFUSED = 'its parent was refused'

/**
 * The row `id` of `table` as a JSON object of all its columns but `_extra`,
 * or `null` when there is no such row — or no such synced table, which a
 * rejection is still recorded for rather than failing the whole batch.
 */
export async function snapshotRow(
  db: SyncSql,
  columns: TableColumns,
  table: string,
  id: string,
): Promise<string | null> {
  if (!isSyncedTable(table)) return null
  // Only names from the schema ever reach the SQL.
  const pairs = (columns.get(table) ?? [])
    .filter((c) => c.name !== EXTRA_COLUMN)
    .map((c) => `'${c.name}', ${c.name}`)
    .join(', ')
  const row = await getOptional<{ snapshot: string }>(
    db,
    `SELECT json_object(${pairs}) AS snapshot FROM ${table} WHERE id = ?`,
    [id],
  )
  return row?.snapshot ?? null
}

/**
 * Records each refusal with its code and reason, and the row as this device
 * has it. The caller runs this in a write transaction and **before**
 * completing the batch.
 *
 * An entry already recorded and not yet dismissed — same table, row, op and
 * data — is skipped. That is the crash case: the app died between recording
 * and completing, so the same batch is uploaded, refused and recorded again.
 */
export async function recordRejections(
  db: SyncSql,
  columns: TableColumns,
  refusals: readonly Refusal[],
): Promise<void> {
  const withSnapshots = []
  for (const r of refusals) {
    withSnapshots.push({
      ...r,
      localRow: await snapshotRow(db, columns, r.entry.table, r.entry.id),
    })
  }
  await recordWithSnapshots(db, withSnapshots)
}

/** [`recordRejections`], with the snapshots taken by the caller. */
export async function recordWithSnapshots(
  db: SyncSql,
  refusals: ReadonlyArray<Refusal & { localRow: string | null }>,
): Promise<void> {
  const rejectedAt = nowIso()
  for (const { entry, code, reason, localRow } of refusals) {
    const data = entry.opData === undefined ? null : JSON.stringify(entry.opData)
    const already = await getOptional(
      db,
      `SELECT 1 FROM sync_rejections WHERE dismissed_at IS NULL
       AND table_name = ? AND row_id = ? AND op = ? AND data IS ?`,
      [entry.table, entry.id, entry.op, data],
    )
    if (already) continue
    await db.execute(
      `INSERT INTO sync_rejections
       (table_name, row_id, op, data, local_row, code, reason, rejected_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [entry.table, entry.id, entry.op, data, localRow, code, reason, rejectedAt],
    )
  }
}

/** Newest first. Dismissed ones only when asked for. */
export async function listRejections(db: SyncSql, includeDismissed: boolean): Promise<Rejection[]> {
  const rows = await db.getAll<Record<string, unknown>>(
    `SELECT id, table_name, row_id, op, data, local_row, code, reason, rejected_at, dismissed_at
     FROM sync_rejections ${includeDismissed ? '' : 'WHERE dismissed_at IS NULL'}
     ORDER BY id DESC`,
  )
  return rows.map((r) => ({
    id: r.id as number,
    tableName: r.table_name as string,
    rowId: r.row_id as string,
    op: r.op as string,
    data: (r.data as string | null) ?? null,
    localRow: (r.local_row as string | null) ?? null,
    code: r.code as number,
    reason: r.reason as string,
    rejectedAt: r.rejected_at as string,
    dismissedAt: (r.dismissed_at as string | null) ?? null,
  }))
}

/**
 * Marks one as seen. Dismissing it again keeps the first time; an id that
 * does not exist is an error.
 */
export async function dismissRejection(db: SyncSql, id: number): Promise<void> {
  if (!(await getOptional(db, 'SELECT 1 FROM sync_rejections WHERE id = ?', [id]))) {
    throw new Error(`no rejected change with id ${id}`)
  }
  await db.execute(
    'UPDATE sync_rejections SET dismissed_at = ? WHERE id = ? AND dismissed_at IS NULL',
    [nowIso(), id],
  )
}

/** How a restore refuses a row whose parent is not here: `PARENT_MISSING:<parent table>`. */
export const PARENT_MISSING = 'PARENT_MISSING'
/** How a restore refuses a rejection that holds no snapshot of its row. */
export const NOTHING_TO_RESTORE = 'NOTHING_TO_RESTORE'

/**
 * Puts the row a rejection is about back on this device as its snapshot has
 * it — a local write like any other, so the CRUD triggers queue it for
 * upload, and the row as it last was here reaches the server after all. A
 * row still here takes the snapshot's values; one that is gone is inserted.
 * Columns the snapshot names that this build's table does not have (it came
 * from an older build) are left out.
 *
 * Every undismissed rejection of the same row is dismissed with it: the
 * snapshot is the row as it last was, which holds all their changes.
 *
 * Refuses a rejection without a snapshot (`NOTHING_TO_RESTORE`: a refused
 * delete, say, whose row is still here), and one whose parent row is not on
 * this device (`PARENT_MISSING:<table>`): restore the parent's own rejection
 * first. The caller runs this in a write transaction.
 */
export async function restoreRejection(
  db: SyncSql,
  columns: TableColumns,
  id: number,
): Promise<void> {
  const r = await getOptional<{ table_name: string; row_id: string; local_row: string | null }>(
    db,
    'SELECT table_name, row_id, local_row FROM sync_rejections WHERE id = ?',
    [id],
  )
  if (!r) throw new Error(`no rejected change with id ${id}`)
  const table = r.table_name
  const snapshot = r.local_row === null ? null : parseRow(r.local_row)
  if (!isSyncedTable(table) || snapshot === null) throw new Error(NOTHING_TO_RESTORE)
  // Only names from the schema ever reach the SQL: the snapshot's keys are
  // kept where this build's table has a column of that name.
  const known = (columns.get(table) ?? []).map((c) => c.name)
  const fields = Object.entries(snapshot)
    .filter(([name]) => known.includes(name) && name !== EXTRA_COLUMN && name !== 'id')
    .map(([name, value]) => [name, bindable(value)] as const)
  for (const [child, column, parent] of FOREIGN_KEYS) {
    if (child !== table) continue
    const value = snapshot[column]
    if (value === null || value === undefined) continue
    if (!(await getOptional(db, `SELECT 1 FROM ${parent} WHERE id = ?`, [value]))) {
      throw new Error(`${PARENT_MISSING}:${parent}`)
    }
  }
  const rowId = r.row_id
  if (await getOptional(db, `SELECT 1 FROM ${table} WHERE id = ?`, [rowId])) {
    if (fields.length > 0) {
      const sets = fields.map(([name]) => `${name} = ?`).join(', ')
      await db.execute(`UPDATE ${table} SET ${sets} WHERE id = ?`, [
        ...fields.map(([, value]) => value),
        rowId,
      ])
    }
  } else {
    const names = ['id', ...fields.map(([name]) => name)]
    await db.execute(
      `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
      [rowId, ...fields.map(([, value]) => value)],
    )
  }
  await db.execute(
    `UPDATE sync_rejections SET dismissed_at = ?
     WHERE dismissed_at IS NULL AND table_name = ? AND row_id = ?`,
    [nowIso(), table, rowId],
  )
}

/** A JSON object, or null for anything else. */
function parseRow(json: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(json)
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** A JSON value as SQLite binds it: a boolean is 0 or 1, an object or array its JSON. */
function bindable(value: unknown): string | number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'number' || typeof value === 'string') return value
  return JSON.stringify(value)
}

/**
 * The row `id` of `table` and every row pointing at it, all the way down,
 * the row itself first and every parent before its children.
 */
async function withDescendants(
  db: SyncSql,
  table: SyncedTable,
  id: string,
): Promise<Array<[SyncedTable, string]>> {
  const pending: Array<[SyncedTable, string]> = [[table, id]]
  const ordered: Array<[SyncedTable, string]> = []
  while (pending.length > 0) {
    const [t, rowId] = pending.pop()!
    if (ordered.some(([ot, oi]) => ot === t && oi === rowId)) continue // a parent_id cycle
    for (const [child, column, parent] of FOREIGN_KEYS) {
      if (parent !== t) continue
      const children = await db.getAll<{ id: string }>(
        `SELECT id FROM ${child} WHERE ${column} = ?`,
        [rowId],
      )
      pending.push(...children.map((c): [SyncedTable, string] => [child, c.id]))
    }
    ordered.push([t, rowId])
  }
  return ordered
}

/**
 * Takes every insert the server refused as a [`CONFLICT`] off this device,
 * now, instead of leaving it to the next checkpoint. That checkpoint brings
 * the row that won, and applying it while the loser is still here trips the
 * same unique index locally: the checkpoint fails, and so does every one
 * after it, and the device never receives anything again.
 *
 * The delete goes through the CRUD triggers like any other write, so
 * PowerSync still counts the row as changed here and the checkpoint puts back
 * whatever the server holds under that id — but the delete it queued is
 * dropped: the server never had the row. Only queue entries this call created
 * are dropped; the caller holds the writer, so nothing else can have queued
 * in between. Run it after [`recordRejections`] and in the same transaction.
 *
 * The row's local descendants go with it, or the transaction could not
 * commit: they would point at a row that is gone. Each is recorded here, as
 * it is now ([`PARENT_REFUSED`]), and every op still queued for it is
 * dropped: nothing of the subtree is uploaded, and nothing is lost
 * unrecorded. A descendant refused in this same batch is recorded already.
 */
export async function withdrawConflicts(
  db: SyncSql,
  columns: TableColumns,
  refusals: readonly Refusal[],
): Promise<void> {
  const conflicts = refusals.filter(
    (r) => r.code === CONFLICT && r.entry.op === 'PUT' && isSyncedTable(r.entry.table),
  )
  if (conflicts.length === 0) return
  const before = await getOptional<{ max: number }>(
    db,
    'SELECT coalesce(max(id), 0) AS max FROM ps_crud',
  )
  const answered = (table: string, id: string) =>
    refusals.some((r) => r.entry.table === table && r.entry.id === id)
  for (const { entry } of conflicts) {
    const subtree = await withDescendants(db, entry.table as SyncedTable, entry.id)
    for (const [childTable, childId] of subtree.slice(1)) {
      if (answered(childTable, childId)) continue
      const localRow = await snapshotRow(db, columns, childTable, childId)
      await recordWithSnapshots(db, [
        {
          entry: { op: 'PUT', table: childTable, id: childId } as CrudEntry,
          code: CONFLICT,
          reason: PARENT_REFUSED,
          localRow,
        },
      ])
      await db.execute(
        "DELETE FROM ps_crud WHERE json_extract(data, '$.type') = ? AND json_extract(data, '$.id') = ?",
        [childTable, childId],
      )
    }
    // Children before their parents: the reverse of the order found.
    for (const [t, rowId] of [...subtree].reverse()) {
      await db.execute(`DELETE FROM ${t} WHERE id = ?`, [rowId])
    }
  }
  await db.execute('DELETE FROM ps_crud WHERE id > ?', [before?.max ?? 0])
}
