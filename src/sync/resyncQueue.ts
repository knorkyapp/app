import type { CrudEntry } from '@powersync/common'
import { snapshotRow } from './rejections'
import type { SyncSql } from './sql'
import { SYNCED_TABLES, type TableColumns } from './tables'

// What a resync and an "Upload and merge" do with the changes still waiting
// to upload. Split from controller.ts, whose transitions use them.

/**
 * What a forced resync does with the upload queue: the rows with a waiting
 * insert, to queue again as a back-fill (each once, in queue order), and the
 * edits and deletes of every other row, to keep in the not-saved list. An
 * edit or delete of a row inserted here is neither: the back-fill sends the
 * row as it is now, and a row inserted and deleted here never reached the
 * server at all.
 */
export function splitForResync(entries: readonly CrudEntry[]): {
  inserts: Array<[string, string]>
  edits: CrudEntry[]
} {
  const inserts: Array<[string, string]> = []
  for (const e of entries) {
    if (e.op === 'PUT' && !inserts.some(([t, id]) => t === e.table && id === e.id)) {
      inserts.push([e.table, e.id])
    }
  }
  const edits = entries.filter((e) => !inserts.some(([t, id]) => t === e.table && id === e.id))
  return { inserts, edits }
}

/**
 * The last waiting insert of each row in `inserts` that is no longer on this
 * device — so the back-fill cannot send it — unless a delete of the row is
 * queued after it: inserted and deleted here, it never mattered to the
 * server. Such an insert is kept as not saved, with the data it was queued with.
 */
export async function insertsWhoseRowIsGone(
  db: SyncSql,
  columns: TableColumns,
  entries: readonly CrudEntry[],
  inserts: ReadonlyArray<readonly [string, string]>,
): Promise<CrudEntry[]> {
  const lost: CrudEntry[] = []
  for (const [table, id] of inserts) {
    if ((await snapshotRow(db, columns, table, id)) !== null) continue
    const ofRow = entries.filter((e) => e.table === table && e.id === id)
    const lastPut = ofRow.map((e) => e.op).lastIndexOf('PUT' as CrudEntry['op'])
    if (lastPut < 0) continue
    if (!ofRow.slice(lastPut).some((e) => e.op === 'DELETE')) lost.push(ofRow[lastPut])
  }
  return lost
}

/**
 * Dismisses every change a sign-out kept in the list without sending it
 * (code `0`, `reason`) whose row is on this device: "Upload and merge" has
 * just queued each such row as it is now, so the change is uploaded after
 * all. A kept delete, whose row is gone, stays.
 */
export async function dismissBackfilled(db: SyncSql, reason: string): Promise<void> {
  const now = new Date().toISOString()
  for (const table of SYNCED_TABLES) {
    await db.execute(
      `UPDATE sync_rejections SET dismissed_at = ?
       WHERE dismissed_at IS NULL AND code = 0 AND reason = ? AND table_name = ?
         AND row_id IN (SELECT id FROM ${table})`,
      [now, reason, table],
    )
  }
}
