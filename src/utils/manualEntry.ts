// Where time added by hand for a day goes. Only the day and the length are
// asked for, so the entry needs a place on the clock: it starts at 09:00,
// moves earlier when it would run past midnight, and today never runs past
// the present when it fits before it.

/** The longest entry one day holds. */
export const MAX_DAY_MS = 24 * 3_600_000

const START_HOUR = 9

/** Where time added from the calendar starts when no hour was clicked: 09:00. */
export const DEFAULT_START_MINUTES = START_HOUR * 60

/**
 * The start and end of `ms` of work added by hand on `dayKey` (`YYYY-MM-DD`,
 * local), or null when that is no time or more than a day holds.
 */
export function manualEntryRange(
  dayKey: string,
  ms: number,
  nowMs: number,
): { startTime: string; endTime: string } | null {
  const [y, m, d] = dayKey.split('-').map(Number)
  if (!y || !m || !d || !(ms > 0)) return null
  // the next midnight, not +24h: a day with a clock change is 23 or 25 hours
  const dayStart = new Date(y, m - 1, d).getTime()
  const dayEnd = new Date(y, m - 1, d + 1).getTime()
  if (ms > dayEnd - dayStart) return null

  let start = Math.min(new Date(y, m - 1, d, START_HOUR).getTime(), dayEnd - ms)
  const today = nowMs >= dayStart && nowMs < dayEnd
  if (today && start + ms > nowMs) start = Math.max(dayStart, nowMs - ms)
  return {
    startTime: new Date(start).toISOString(),
    endTime: new Date(start + ms).toISOString(),
  }
}

/**
 * The start and end of `ms` of work added by hand on `dayKey` (`YYYY-MM-DD`,
 * local) from `startMinutes` past midnight, or null when that is no time, an
 * hour the day does not have, or work that would run past the day's end.
 */
export function manualEntryRangeAt(
  dayKey: string,
  startMinutes: number,
  ms: number,
): { startTime: string; endTime: string } | null {
  const [y, m, d] = dayKey.split('-').map(Number)
  if (!y || !m || !d || !(ms > 0)) return null
  if (!Number.isInteger(startMinutes) || startMinutes < 0 || startMinutes >= 24 * 60) return null
  const start = new Date(y, m - 1, d, 0, startMinutes).getTime()
  // the next midnight, not +24h: a day with a clock change is 23 or 25 hours
  const dayEnd = new Date(y, m - 1, d + 1).getTime()
  if (start + ms > dayEnd) return null
  return {
    startTime: new Date(start).toISOString(),
    endTime: new Date(start + ms).toISOString(),
  }
}

/**
 * A whole number typed into an hours or minutes field, from 0 to `max`, or
 * null when it is not one. An empty field counts as 0: "2 hours" needs no
 * minutes typed.
 */
export function readWholeNumber(value: number | string, max: number): number | null {
  if (typeof value === 'string' && value.trim() === '') return 0
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 && n <= max ? n : null
}
