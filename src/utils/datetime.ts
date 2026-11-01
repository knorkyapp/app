// Helpers to bridge <input type="datetime-local"> (local wall-clock, minute precision)
// and the ISO-8601 UTC strings stored in the database.
import { clockNow } from '@/utils/clock'

const pad = (n: number): string => String(n).padStart(2, '0')

/** ISO-8601 UTC -> "YYYY-MM-DDTHH:mm" in the user's local time. */
export function isoToLocalInput(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** "YYYY-MM-DDTHH:mm" (local) -> ISO-8601 UTC. */
export function localInputToIso(local: string): string {
  return new Date(local).toISOString()
}

/** "YYYY-MM-DD" (local date) at 00:00 local -> ISO-8601 UTC. */
export function localDateStartToIso(date: string): string {
  return new Date(`${date}T00:00`).toISOString()
}

/** Supported display date formats; `auto` follows the app language. */
export type DateFormat = 'auto' | 'iso' | 'eu' | 'us'
export const DATE_FORMATS: DateFormat[] = ['auto', 'iso', 'eu', 'us']

/**
 * Locale-aware relative day: "today", "yesterday", "3 days ago", "2 weeks ago",
 * "5 months ago". Calendar-day based (uses the native Intl.RelativeTimeFormat).
 */
export function formatRelativeDate(
  input: string,
  locale = 'en',
  now: Date = new Date(clockNow()),
): string {
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const dayDiff = Math.round((startOfDay(new Date(input)) - startOfDay(now)) / 86_400_000)
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const absDays = Math.abs(dayDiff)
  if (absDays < 7) return rtf.format(dayDiff, 'day')
  if (absDays < 30) return rtf.format(Math.round(dayDiff / 7), 'week')
  if (absDays < 365) return rtf.format(Math.round(dayDiff / 30), 'month')
  return rtf.format(Math.round(dayDiff / 365), 'year')
}

/**
 * Locale-aware relative instant: "now", "5 minutes ago", "3 hours ago", and
 * past a day the calendar-day wording of `formatRelativeDate`.
 */
export function formatRelativeTime(
  input: string,
  locale = 'en',
  now: Date = new Date(clockNow()),
): string {
  const seconds = Math.round((new Date(input).getTime() - now.getTime()) / 1000)
  const abs = Math.abs(seconds)
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (abs < 60) return rtf.format(0, 'second')
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute')
  if (abs < 86_400) return rtf.format(Math.round(seconds / 3600), 'hour')
  return formatRelativeDate(input, locale, now)
}

/** A coarse relative-date bucket for grouping (e.g. today / this week / 2 weeks ago). */
export interface RelativeBucket {
  /** Stable grouping key. */
  key: string
  /** Localized label, e.g. "yesterday", "vor 2 Wochen". */
  label: string
  /** Distance into the past (0 = most recent) for ordering groups. */
  order: number
}

const startOfDayMs = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/** Bucket a date into a coarse relative group (today, yesterday, weeks, months, years). */
export function relativeBucket(
  input: string,
  locale = 'en',
  now: Date = new Date(clockNow()),
): RelativeBucket {
  const dayDiff = Math.round((startOfDayMs(new Date(input)) - startOfDayMs(now)) / 86_400_000)
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (dayDiff === 0) return { key: 'd0', label: rtf.format(0, 'day'), order: 0 }
  if (dayDiff === -1) return { key: 'd1', label: rtf.format(-1, 'day'), order: 1 }
  const absDays = Math.abs(dayDiff)
  if (absDays < 7) return { key: 'w0', label: rtf.format(0, 'week'), order: 2 }
  const weeks = Math.floor(absDays / 7)
  if (weeks < 5) return { key: `w${weeks}`, label: rtf.format(-weeks, 'week'), order: 2 + weeks }
  const months = Math.floor(absDays / 30)
  if (months < 12)
    return { key: `m${months}`, label: rtf.format(-months, 'month'), order: 10 + months }
  const years = Math.floor(absDays / 365)
  return { key: `y${years}`, label: rtf.format(-years, 'year'), order: 100 + years }
}

/** A coarse, fixed-set bucket for grouping done tasks into broad ranges. */
export interface CoarseBucket {
  /** Stable grouping key: today | week | month | older. */
  key: 'today' | 'week' | 'month' | 'older'
  /** Distance into the past (0 = most recent) for ordering groups. */
  order: number
  /** i18n key for the group heading (translated by the caller). */
  labelKey: string
}

/**
 * Collapse a date into one of four broad, calendar-day buckets (relative to now):
 * today, this week (1–6 days), this month (7–30 days), older (> 30 days).
 * Returns an i18n key rather than a label so the caller stays the source of copy.
 */
export function coarseBucket(input: string, now: Date = new Date(clockNow())): CoarseBucket {
  const dayDiff = Math.round((startOfDayMs(new Date(input)) - startOfDayMs(now)) / 86_400_000)
  const absDays = Math.abs(dayDiff)
  if (dayDiff === 0) return { key: 'today', order: 0, labelKey: 'tasks.doneBucket.today' }
  if (absDays < 7) return { key: 'week', order: 1, labelKey: 'tasks.doneBucket.thisWeek' }
  if (absDays < 31) return { key: 'month', order: 2, labelKey: 'tasks.doneBucket.thisMonth' }
  return { key: 'older', order: 3, labelKey: 'tasks.doneBucket.older' }
}

/** ISO bounds of the local day containing `now` (midnight → next midnight). */
export function todayRange(now: Date = new Date(clockNow())): { from: string; to: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return { from: start.toISOString(), to: end.toISOString() }
}

/** Format a date (local time) per the chosen format. Default ISO 8601 (YYYY-MM-DD). */
export function formatDate(input: string, format: DateFormat = 'iso', locale = 'en'): string {
  const d = new Date(input)
  // the language's own numeric date: 30.10.2026 in German, 10/30/2026 in English
  if (format === 'auto') {
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(d)
  }
  const y = String(d.getFullYear())
  const m = pad(d.getMonth() + 1)
  const day = pad(d.getDate())
  switch (format) {
    case 'eu':
      return `${day}.${m}.${y}`
    case 'us':
      return `${m}/${day}/${y}`
    case 'iso':
    default:
      return `${y}-${m}-${day}`
  }
}

/**
 * The same calendar day `n` months back, clamped to the end of the target
 * month: 31 March minus one month is 28/29 February, not 3 March. The time of
 * day is preserved so "exactly n months ago" compares exactly.
 */
export function monthsAgo(n: number, now: Date = new Date(clockNow())): Date {
  const target = new Date(now.getFullYear(), now.getMonth() - n, 1)
  // day 0 of the following month is the last day of the target month
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  return new Date(
    target.getFullYear(),
    target.getMonth(),
    Math.min(now.getDate(), lastDay),
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
    now.getMilliseconds(),
  )
}
