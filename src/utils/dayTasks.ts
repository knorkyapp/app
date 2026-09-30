import type { TimeEntry } from '@/domain/types'
import { localDateKey } from '@/utils/contributions'

/** A task's total tracked time on a single day. */
export interface DayTaskTotal {
  taskId: string
  ms: number
}

/**
 * Sum finished entry durations per task for one local day (`dateKey` = "YYYY-MM-DD"),
 * keeping only tasks that pass `keep` (the same client-scope filter the Dashboard uses).
 * Returned longest-first.
 */
export function dayTaskTotals(
  entries: TimeEntry[],
  dateKey: string,
  keep: (taskId: string) => boolean,
): DayTaskTotal[] {
  const totals = new Map<string, number>()
  for (const e of entries) {
    if (e.endTime === null || !keep(e.taskId)) continue
    if (localDateKey(new Date(e.startTime)) !== dateKey) continue
    totals.set(e.taskId, (totals.get(e.taskId) ?? 0) + e.durationMs)
  }
  return [...totals.entries()].map(([taskId, ms]) => ({ taskId, ms })).sort((a, b) => b.ms - a.ms)
}
