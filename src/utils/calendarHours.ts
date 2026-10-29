import type { CalEvent } from '@/utils/calendarEvents'

/** The hours a week or day without work shows. */
export const DEFAULT_HOURS = { from: 8, to: 18 }

/**
 * The hours the week or day from `from` to `to` shows: from an hour before
 * its earliest start to an hour after its latest end, on whole hours, within
 * the day. Work that runs past midnight reaches the end of the day.
 */
export function visibleHours(
  events: CalEvent[],
  from: Date,
  to: Date,
): { from: number; to: number } {
  let first = Infinity
  let last = -Infinity
  for (const e of events) {
    if (e.start.getTime() < from.getTime() || e.start.getTime() > to.getTime()) continue
    first = Math.min(first, e.start.getHours() + e.start.getMinutes() / 60)
    const sameDay = e.end.toDateString() === e.start.toDateString()
    last = Math.max(last, sameDay ? e.end.getHours() + e.end.getMinutes() / 60 : 24)
  }
  if (first === Infinity) return DEFAULT_HOURS
  return { from: Math.max(0, Math.floor(first) - 1), to: Math.min(24, Math.ceil(last) + 1) }
}
