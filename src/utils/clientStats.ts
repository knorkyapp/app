import type { TimeEntry } from '@/domain/types'
import { clockNow } from '@/utils/clock'

/** Totals for a dashboard (all clients or a single one). */
export interface DashboardTotals {
  /** Total tracked time (finished entries), in milliseconds. */
  totalMs: number
  /** Distinct calendar days worked within `now`'s month. */
  daysThisMonth: number
  /** Earnings (time * hourly rate) in cents. */
  earnedCents: number
}

/** Totals plus the currency to display them in. */
export interface DashboardStats extends DashboardTotals {
  currency: string
}

/** Who an entry's time belongs to (null: a project without a client), and what an hour of it earns. */
export interface EntryOwner {
  clientId: string | null
  rateCents: number
  currency?: string
}

/** Tracked time as billable hours, rounded to 1/100 h — the same precision the
 *  reports show in the decimal-hours format (e.g. 10.2146 h -> 10.21). */
export function billableHours(totalMs: number): number {
  return Math.round((totalMs / 3_600_000) * 100) / 100
}

/**
 * Earnings in cents for a tracked duration at a given hourly rate (cents/hour).
 * The time is rounded to 1/100 h first, so the money always matches the decimal
 * hours shown (10.21 h × 80 € = 816.80, not 817.17 from the raw seconds). Pass
 * the aggregated total for the unit you're billing (a whole task), not per-entry
 * slices — per-slice rounding would drift.
 */
export function computeEarnedCents(totalMs: number, hourlyRateCents: number): number {
  return centsForHours(billableHours(totalMs), hourlyRateCents)
}

/**
 * Hours (already at 1/100 h) times an hourly rate, rounded half up to a cent.
 * In whole hundredths of an hour, so an exact half cent stays exact:
 * 0.29 h × 65.50 € is 19.00 €, where the float product 18.994999… gave 18.99.
 */
export function centsForHours(hours: number, hourlyRateCents: number): number {
  return Math.round((Math.round(hours * 100) * hourlyRateCents) / 100)
}

/**
 * Compute dashboard totals from entries.
 * `ownerOf(taskId)` resolves an entry's task to its owning client + rate.
 * `keep(taskId)` says whether an entry's time counts (the report's scope).
 */
export function computeDashboardTotals(
  entries: TimeEntry[],
  ownerOf: (taskId: string) => EntryOwner | undefined,
  keep: (taskId: string) => boolean,
  now: Date = new Date(clockNow()),
): DashboardTotals {
  let totalMs = 0
  // accumulate time per rate, then bill each rate once — rounding the summed
  // hours (not each entry) keeps the money consistent with the hours shown.
  const msByRate = new Map<number, number>()
  const days = new Set<string>()
  const year = now.getFullYear()
  const month = now.getMonth()

  for (const e of entries) {
    if (!keep(e.taskId)) continue
    const owner = ownerOf(e.taskId)

    if (e.endTime) {
      const ms = e.durationMs
      totalMs += ms
      const rate = owner?.rateCents ?? 0
      msByRate.set(rate, (msByRate.get(rate) ?? 0) + ms)
    }
    const start = new Date(e.startTime)
    if (start.getFullYear() === year && start.getMonth() === month) {
      days.add(`${start.getMonth()}-${start.getDate()}`)
    }
  }

  let earnedCents = 0
  for (const [rate, ms] of msByRate) earnedCents += computeEarnedCents(ms, rate)

  return { totalMs, daysThisMonth: days.size, earnedCents }
}
