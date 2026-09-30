import type { TimeEntry } from '@/domain/types'
import type { WeekStart } from '@/utils/formatLocale'
import { startOfWeek } from '@/utils/week'

const pad = (n: number): string => String(n).padStart(2, '0')

/** Local date key "YYYY-MM-DD". */
export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Intensity bucket 0..4 for a day's tracked milliseconds (GitHub-style). */
export function contributionLevel(ms: number): number {
  if (ms <= 0) return 0
  const hours = ms / 3_600_000
  if (hours < 2) return 1
  if (hours < 4) return 2
  if (hours < 6) return 3
  return 4
}

/** Sum finished entry durations per local day, for the tasks that pass `keep`. */
export function dailyTotalsMs(
  entries: TimeEntry[],
  keep: (taskId: string) => boolean,
): Map<string, number> {
  const totals = new Map<string, number>()
  for (const e of entries) {
    if (e.endTime === null || !keep(e.taskId)) continue
    const ms = e.durationMs
    const key = localDateKey(new Date(e.startTime))
    totals.set(key, (totals.get(key) ?? 0) + ms)
  }
  return totals
}

export interface ContribDay {
  date: string // YYYY-MM-DD
  ms: number
  level: number // 0..4
  future: boolean // beyond `end` (rendered empty)
}

/**
 * Build `weeks` columns of 7 days, ending with the week containing `end`.
 * Columns start on the given day (GitHub's Sunday by default).
 */
export function buildWeeks(
  daily: Map<string, number>,
  end: Date,
  weeks = 53,
  weekStart: WeekStart = 'sunday',
): ContribDay[][] {
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate())
  const first = startOfWeek(endDay, weekStart)
  first.setDate(first.getDate() - (weeks - 1) * 7)

  const cols: ContribDay[][] = []
  const cursor = new Date(first)
  for (let w = 0; w < weeks; w++) {
    const col: ContribDay[] = []
    for (let d = 0; d < 7; d++) {
      const key = localDateKey(cursor)
      const ms = daily.get(key) ?? 0
      col.push({ date: key, ms, level: contributionLevel(ms), future: cursor > endDay })
      cursor.setDate(cursor.getDate() + 1)
    }
    cols.push(col)
  }
  return cols
}
