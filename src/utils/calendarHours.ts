import type { CalEvent } from '@/utils/calendarEvents'

/** The hours every week and day shows, whatever was worked in it. */
export const DEFAULT_HOURS = { from: 6, to: 22 }

/**
 * The hours the week or day from `from` to `to` shows: the usual hours, so
 * every week looks the same. Work before them starts the day an hour before
 * it, work after them ends it an hour after, on whole hours, within the day.
 * Work that runs past midnight reaches the end of the day.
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
  return {
    from: first < DEFAULT_HOURS.from ? Math.max(0, Math.floor(first) - 1) : DEFAULT_HOURS.from,
    to: last > DEFAULT_HOURS.to ? Math.min(24, Math.ceil(last) + 1) : DEFAULT_HOURS.to,
  }
}
