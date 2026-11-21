import type { DateRange } from '@/domain/types'
import type { WeekStart } from '@/utils/formatLocale'
import type { RangeSpec } from '../catalog/props'

const iso = (d: Date): string => d.toISOString()
const at = (y: number, m: number, d: number): Date => new Date(y, m, d)

function startOfWeek(now: Date, weekStart: WeekStart): Date {
  const first = weekStart === 'sunday' ? 0 : 1
  const back = (now.getDay() - first + 7) % 7
  return at(now.getFullYear(), now.getMonth(), now.getDate() - back)
}

/** Local days [from, to), as the report engine's EntryQuery wants them. */
function span(from: Date, to: Date): DateRange {
  return { from: iso(from), to: iso(to) }
}

/**
 * A widget's range for today, in the user's time zone. Presets move with the
 * calendar, so a widget made in March still shows "this month" in May.
 */
export function resolveRange(range: RangeSpec, now: Date, weekStart: WeekStart): DateRange {
  const y = now.getFullYear()
  const m = now.getMonth()
  const d = now.getDate()
  if (typeof range !== 'string') {
    const [fy, fm, fd] = range.from.split('-').map(Number)
    const [ty, tm, td] = range.to.split('-').map(Number)
    return span(at(fy, fm - 1, fd), at(ty, tm - 1, td + 1))
  }
  switch (range) {
    case 'today':
      return span(at(y, m, d), at(y, m, d + 1))
    case 'thisWeek': {
      const first = startOfWeek(now, weekStart)
      return span(first, at(first.getFullYear(), first.getMonth(), first.getDate() + 7))
    }
    case 'lastWeek': {
      const first = startOfWeek(now, weekStart)
      const f = first.getFullYear()
      const fm = first.getMonth()
      return span(at(f, fm, first.getDate() - 7), first)
    }
    case 'thisMonth':
      return span(at(y, m, 1), at(y, m + 1, 1))
    case 'lastMonth':
      return span(at(y, m - 1, 1), at(y, m, 1))
    case 'last30Days':
      return span(at(y, m, d - 29), at(y, m, d + 1))
    case 'last3Months':
      return span(at(y, m - 2, 1), at(y, m + 1, 1))
    case 'last12Months':
      return span(at(y, m - 11, 1), at(y, m + 1, 1))
    case 'thisYear':
      return span(at(y, 0, 1), at(y + 1, 0, 1))
    case 'lastYear':
      return span(at(y - 1, 0, 1), at(y, 0, 1))
  }
}

/** The span of the same length right before `range`, for "vs. the period before". */
export function previousPeriod(range: DateRange): DateRange {
  const from = Date.parse(range.from)
  const to = Date.parse(range.to)
  return { from: new Date(from - (to - from)).toISOString(), to: range.from }
}
