// The one definition of "which day starts a week". Every `(getDay() + 6) % 7`
// in the app routes through here so the week-start setting has a single seam.

import type { WeekStart } from '@/utils/formatLocale'

/** 0..6 where 0 is the week's first day per the setting. */
export function weekdayIndex(date: Date, weekStart: WeekStart): number {
  return weekStart === 'sunday' ? date.getDay() : (date.getDay() + 6) % 7
}

/** Local midnight of the first day of the week containing `date`. */
export function startOfWeek(date: Date, weekStart: WeekStart): Date {
  // local date arithmetic (DST-safe) rather than subtracting 86.4e6 ms
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  d.setDate(d.getDate() - weekdayIndex(d, weekStart))
  return d
}
