import type { WeekStart } from '@/utils/formatLocale'
import { startOfWeek } from '@/utils/week'

const pad = (n: number): string => String(n).padStart(2, '0')

export interface DayNode {
  key: string // "YYYY-MM-DD"
  date: string // "YYYY-MM-DD"
  ms: number
}
export interface WeekNode {
  key: string // "YYYY-Www" using the ISO week-year
  isoWeek: number
  year: number // ISO week-year
  ms: number
  days: DayNode[]
}
export interface MonthNode {
  key: string // "YYYY-MM" calendar year+month
  year: number
  month: number // 0-based calendar month
  ms: number
  weeks: WeekNode[]
}

/** ISO-8601 week number (Mon–Sun, Thursday-anchored) and its week-year. */
export function isoWeek(date: Date): { year: number; week: number } {
  // Copy to UTC midnight to avoid DST edge cases, then shift to the Thursday.
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  const day = d.getUTCDay() || 7 // Sun=0 -> 7
  d.setUTCDate(d.getUTCDate() + 4 - day) // move to Thursday of this ISO week
  const year = d.getUTCFullYear()
  const yearStart = Date.UTC(year, 0, 1)
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7)
  return { year, week }
}

/** Parse a "YYYY-MM-DD" local date key into a local Date at midnight. */
function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/**
 * Build a Month → Week → Day tree from daily tracked-ms totals.
 * Only days with ms > 0 are included; empty weeks/months never appear.
 * Weeks start on the configured day (`weekStart`, default Monday). A week
 * spanning two calendar months appears under both, each holding only that
 * month's days. Sorted newest-first.
 */
export function buildActivityTree(
  daily: Map<string, number>,
  weekStart: WeekStart = 'monday',
): MonthNode[] {
  const months = new Map<string, MonthNode>()

  for (const [date, ms] of daily) {
    if (ms <= 0) continue
    const d = parseKey(date)
    const monthKey = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
    let month = months.get(monthKey)
    if (!month) {
      month = { key: monthKey, year: d.getFullYear(), month: d.getMonth(), ms: 0, weeks: [] }
      months.set(monthKey, month)
    }
    month.ms += ms

    // The week's identity is its first day; the label is still the ISO week
    // number, read off the Thursday inside that same week (Monday start:
    // start+3, today's ISO number unchanged; Sunday start: start+4, the ISO
    // week that overlaps the Sun-Sat span most). Each startOfWeek maps to
    // exactly one Thursday, so two different weeks never collide on this key.
    const start = startOfWeek(d, weekStart)
    const thursday = new Date(start)
    thursday.setDate(start.getDate() + ((4 - start.getDay() + 7) % 7))
    const iso = isoWeek(thursday)
    const weekKey = `${iso.year}-W${pad(iso.week)}`
    let week = month.weeks.find((w) => w.key === weekKey)
    if (!week) {
      week = { key: weekKey, isoWeek: iso.week, year: iso.year, ms: 0, days: [] }
      month.weeks.push(week)
    }
    week.ms += ms
    week.days.push({ key: date, date, ms })
  }

  const result = [...months.values()].sort((a, b) => b.key.localeCompare(a.key))
  for (const month of result) {
    month.weeks.sort((a, b) => b.isoWeek - a.isoWeek || b.year - a.year)
    for (const week of month.weeks) {
      week.days.sort((a, b) => b.date.localeCompare(a.date))
    }
  }
  return result
}
