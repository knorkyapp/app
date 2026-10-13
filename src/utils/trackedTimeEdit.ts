import type { TimeEntry } from '@/domain/types'

/** One storage write that a retimed row needs. */
export type EntryEdit =
  | { kind: 'update'; id: string; startTime: string; endTime: string }
  | { kind: 'delete'; id: string }

/** `entry` ending `ms` after its start. */
function lasting(entry: TimeEntry, ms: number): EntryEdit {
  return {
    kind: 'update',
    id: entry.id,
    startTime: entry.startTime,
    endTime: new Date(Date.parse(entry.startTime) + ms).toISOString(),
  }
}

/**
 * Writes that make `entries` credit `targetMs` in total.
 *
 * Counted in credited time (`durationMs`), the time the task is given: an
 * entry that ran beside other timers holds only its share of its clock time,
 * and that share is what the history shows.
 *
 * `entries` are the finished entries behind one history row — a whole day, or a
 * single entry — newest first. Start times are never moved: the newest entry
 * takes extra time, and time taken away is eaten backwards from the newest,
 * dropping entries that reach zero. An entry that changes ends where its new
 * length says, and is no longer shared: an edited entry is never divided (see
 * the repository's `updateEntry`). A row with nothing finished cannot be
 * retimed, so it yields no writes.
 */
export function planTrackedTimeEdit(entries: TimeEntry[], targetMs: number): EntryEdit[] {
  const finished = entries.filter((e) => e.endTime !== null)
  if (finished.length === 0) return []

  const target = Math.max(0, Math.round(targetMs))
  const current = finished.reduce((sum, e) => sum + e.durationMs, 0)
  const delta = target - current
  if (delta === 0) return []

  if (delta > 0) return [lasting(finished[0], finished[0].durationMs + delta)]

  const edits: EntryEdit[] = []
  let remaining = -delta
  for (const e of finished) {
    if (remaining <= 0) break
    if (remaining >= e.durationMs) {
      edits.push({ kind: 'delete', id: e.id })
      remaining -= e.durationMs
      continue
    }
    edits.push(lasting(e, e.durationMs - remaining))
    remaining = 0
  }
  return edits
}
