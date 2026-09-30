import type { TimeEntry } from '@/domain/types'

/** One storage write that a retimed row needs. */
export type EntryEdit =
  | { kind: 'update'; id: string; startTime: string; endTime: string }
  | { kind: 'delete'; id: string }

function wallClockMs(entry: TimeEntry): number {
  return Math.max(0, Date.parse(entry.endTime as string) - Date.parse(entry.startTime))
}

/**
 * Writes that make `entries` add up to `targetMs`.
 *
 * `entries` are the finished entries behind one history row — a whole day, or a
 * single entry — newest first. Start times are never moved: the newest entry's
 * end absorbs extra time, and time taken away is eaten backwards from the
 * newest, dropping entries that reach zero. A row with nothing finished cannot
 * be retimed, so it yields no writes.
 */
export function planTrackedTimeEdit(entries: TimeEntry[], targetMs: number): EntryEdit[] {
  const finished = entries.filter((e) => e.endTime !== null)
  if (finished.length === 0) return []

  const target = Math.max(0, Math.round(targetMs))
  const current = finished.reduce((sum, e) => sum + wallClockMs(e), 0)
  const delta = target - current
  if (delta === 0) return []

  if (delta > 0) {
    const newest = finished[0]
    return [
      {
        kind: 'update',
        id: newest.id,
        startTime: newest.startTime,
        endTime: new Date(Date.parse(newest.endTime as string) + delta).toISOString(),
      },
    ]
  }

  const edits: EntryEdit[] = []
  let remaining = -delta
  for (const e of finished) {
    if (remaining <= 0) break
    const duration = wallClockMs(e)
    if (remaining >= duration) {
      edits.push({ kind: 'delete', id: e.id })
      remaining -= duration
      continue
    }
    edits.push({
      kind: 'update',
      id: e.id,
      startTime: e.startTime,
      endTime: new Date(Date.parse(e.endTime as string) - remaining).toISOString(),
    })
    remaining = 0
  }
  return edits
}
