// A task's due date: a day in the user's own calendar, written YYYY-MM-DD,
// with no time of day and no time zone. "Today" is the device's local day.
import type { InjectionKey } from 'vue'
import { clockNow } from '@/utils/clock'
import type { DateFormat } from '@/utils/datetime'

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** How a due date relates to today: what the card says and how it looks. */
export type DueState = 'overdue' | 'today' | 'tomorrow' | 'thisWeek' | 'later'

const pad = (n: number): string => String(n).padStart(2, '0')

/** `date`'s local day as YYYY-MM-DD. */
export function localDay(date: Date = new Date(clockNow())): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Whether `value` is a real calendar day written YYYY-MM-DD. */
export function isDueDate(value: string): boolean {
  const m = DAY.exec(value)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(y, mo - 1, d)
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d
}

/** The local midnight that starts `day`. */
function startOf(day: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** Whole days from `today` to `day`: 0 today, 1 tomorrow, -1 yesterday. */
export function daysUntil(day: string, today: string = localDay()): number {
  // rounded, so a day with a clock change in it still counts as one
  return Math.round((startOf(day).getTime() - startOf(today).getTime()) / 86_400_000)
}

export function dueState(day: string, today: string = localDay()): DueState {
  const days = daysUntil(day, today)
  if (days < 0) return 'overdue'
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days < 7) return 'thisWeek'
  return 'later'
}

/**
 * The date as words, without "today" or "tomorrow": a weekday within the
 * coming week, otherwise day and month, and the year when it is not this one.
 */
export function dueDayText(day: string, locale: string, today: string = localDay()): string {
  const date = startOf(day)
  const days = daysUntil(day, today)
  if (days > 1 && days < 7) {
    return new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(date)
  }
  const sameYear = day.slice(0, 4) === today.slice(0, 4)
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date)
}

/** How a page writes dates: its language and date format. */
export interface DateLook {
  readonly locale: string
  readonly dateFormat: DateFormat
}

/**
 * Provided by a page without the app's settings (the guest page), so a due
 * badge writes dates the page's way instead of reading the settings store.
 */
export const DATE_LOOK: InjectionKey<DateLook> = Symbol('date-look')
