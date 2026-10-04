import type { CrudEntry } from '@powersync/common'
import { recordRejections } from './rejections'
import { getOptional, type SyncSql } from './sql'
import type { TableColumns } from './tables'

/**
 * The upload queue and PowerSync's memory of the server, as sign-out, resync
 * and rebuild handle them: count the queue, keep what it holds as rejections,
 * and forget the server's state.
 */

/** The code a change that was never sent is recorded with. */
export const NOT_SENT = 0

/** Changes waiting to upload, and refused changes not yet dismissed. */
export async function counts(db: SyncSql): Promise<{ pending: number; rejections: number }> {
  const pending = await getOptional<{ n: number }>(db, 'SELECT count(*) AS n FROM ps_crud')
  const rejections = await getOptional<{ n: number }>(
    db,
    'SELECT count(*) AS n FROM sync_rejections WHERE dismissed_at IS NULL',
  )
  return { pending: pending?.n ?? 0, rejections: rejections?.n ?? 0 }
}

/** The upload queue, oldest first, read the way PowerSync reads it. */
export async function pendingEntries(db: SyncSql): Promise<CrudEntry[]> {
  const rows = await db.getAll<{ id: number; tx_id: number; data: string }>(
    'SELECT id, tx_id, data FROM ps_crud ORDER BY id',
  )
  return rows.map((r) => {
    let q: {
      op: string
      type: string
      id: string
      data?: Record<string, unknown>
      metadata?: string
    }
    try {
      q = JSON.parse(r.data)
    } catch (err) {
      throw new Error(`reading queued change ${r.id}: ${String(err)}`)
    }
    return {
      clientId: r.id,
      transactionId: r.tx_id,
      op: q.op,
      table: q.type,
      id: q.id,
      opData: q.data ?? undefined,
      metadata: q.metadata ?? undefined,
    } as CrudEntry
  })
}

/**
 * Copies every waiting change into `sync_rejections` (code `0`, with the row
 * as it is now) — or, unless `force`, reports how many there are.
 */
export async function keepPending(
  db: SyncSql,
  columns: TableColumns,
  force: boolean,
  reason: string,
): Promise<{ kept: true } | { pending: number }> {
  const entries = await pendingEntries(db)
  if (entries.length === 0) return { kept: true }
  if (!force) return { pending: entries.length }
  await recordRejections(
    db,
    columns,
    entries.map((entry) => ({ entry, code: NOT_SENT, reason })),
  )
  return { kept: true }
}

/**
 * Forgets everything PowerSync knows about the server — buckets, oplog, the
 * upload queue — and leaves the rows alone (no raw table declares a `clear`
 * statement). Runs in a write transaction: the core requires one.
 */
export async function clearServerState(db: SyncSql): Promise<void> {
  try {
    await db.execute('SELECT powersync_clear(0)')
  } catch (err) {
    throw new Error(`clearing the sync state: ${err instanceof Error ? err.message : String(err)}`)
  }
}
