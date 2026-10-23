import type { Rejection } from '@/sync/rejections'

/** The kept changes of one row, as the list shows them: the newest stands for all. */
export interface RejectionGroup {
  newest: Rejection
  /** Every listed rejection of the row, newest first, the newest included. */
  ids: number[]
}

/**
 * Groups rejections by row, in the order of their newest. A rebuild keeps
 * every queued change of a row — a running timer alone writes one every
 * 15 seconds — and a list of three hundred lines that all say the same
 * thing is no list. The newest carries the latest snapshot, which is what a
 * restore puts back; dismissing the group dismisses them all.
 */
export function groupRejections(rows: readonly Rejection[]): RejectionGroup[] {
  const byRow = new Map<string, RejectionGroup>()
  for (const r of rows) {
    const key = `${r.tableName}\u0000${r.rowId}`
    const group = byRow.get(key)
    if (group) group.ids.push(r.id)
    else byRow.set(key, { newest: r, ids: [r.id] })
  }
  return [...byRow.values()]
}
