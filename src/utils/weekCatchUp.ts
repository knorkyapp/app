import type { ClientGoal } from '@/domain/types'
import { localDateKey } from './contributions'
import { monthDays, monthRange, weeklyTargetMinutes, type Range } from './workGoal'

const MS_PER_MIN = 60_000

/** One goal as this week's target: what the week should reach, and by tonight. */
export interface WeekTarget {
  id: string
  /** Raw label; may be empty. The view supplies the "Goal {n}" fallback. */
  label: string
  /** What this week should reach in all. */
  weeklyMs: number
  /** What it should have reached by the end of today; null when no day counts. */
  byNowMs: number | null
}

const sortedBySize = (goals: ClientGoal[]) => [...goals].sort((a, b) => a.minutes - b.minutes)

/** The local days of a week, first to last. */
function daysOf(week: Range): Date[] {
  const days: Date[] = []
  for (const d = new Date(week.fromMs); d.getTime() < week.toMs; d.setDate(d.getDate() + 1)) {
    days.push(new Date(d))
  }
  return days
}

/**
 * The part of a week that lies in the month of `now`. A week over the month's
 * edge (Mon 30 Nov – Sun 6 Dec) is only its days in this month (30 Nov): the
 * month's goals count those alone, and the rest belongs to the next month.
 */
export function monthPartOfWeek(week: Range, now: Date): Range {
  const month = monthRange(now)
  return { fromMs: Math.max(week.fromMs, month.fromMs), toMs: Math.min(week.toMs, month.toMs) }
}

/** The time tracked on the days of a range, from per-day totals. */
export function trackedOnDays(daily: ReadonlyMap<string, number>, range: Range): number {
  return daysOf(range).reduce((sum, day) => sum + (daily.get(localDateKey(day)) ?? 0), 0)
}

/**
 * The working days of a week, and how many of them are today or before. A
 * day of this month is one when `working` holds it; a day of another month
 * (the week runs over the month's edge) when it is Monday to Friday, the
 * selection every month starts from.
 */
export function weekWorkingDays(
  week: Range,
  working: ReadonlySet<string>,
  now: Date,
): { done: number; total: number } {
  const todayKey = localDateKey(now)
  const monthPrefix = todayKey.slice(0, 7)
  let done = 0
  let total = 0
  for (const day of daysOf(week)) {
    const key = localDateKey(day)
    const weekday = day.getDay()
    const isWorking = key.startsWith(monthPrefix)
      ? working.has(key)
      : weekday !== 0 && weekday !== 6
    if (!isWorking) continue
    total++
    if (key <= todayKey) done++
  }
  return { done, total }
}

/**
 * Each goal as a plain week: the month spread evenly over its weeks, whatever
 * the weeks before did. "By now" is that week's share of the working days
 * gone, today included. `share` is the part of a whole week that counts: a
 * week cut at the month's edge with one working day of five asks a fifth.
 */
export function plainWeekTargets(
  goals: ClientGoal[],
  days: { done: number; total: number },
  share = 1,
): WeekTarget[] {
  return sortedBySize(goals).map((g) => {
    const weeklyMs = weeklyTargetMinutes(g.minutes) * MS_PER_MIN * share
    return {
      id: g.id,
      label: g.label,
      weeklyMs,
      byNowMs: days.total > 0 ? (weeklyMs * days.done) / days.total : null,
    }
  })
}

/**
 * Each goal as what this week has to reach to bring the month back on pace by
 * its end: what the month should have by the week's last day at an even pace
 * over its working days, less what earlier weeks did. Weeks gone by without
 * work make it bigger — after two idle weeks it asks for about three; weeks
 * ahead of the pace make it smaller. It holds still while you work this week.
 * A week that runs past the month's end owes the whole month. "By now" is
 * the same pace measured to the end of today.
 */
export function catchUpWeekTargets(
  weekMs: number,
  monthMs: number,
  goals: ClientGoal[],
  working: ReadonlySet<string>,
  now: Date,
  week: Range,
): WeekTarget[] {
  const monthKeys = monthDays(now)
    .map((d) => d.dateKey)
    .filter((key) => working.has(key))
  const total = monthKeys.length
  const lastOfWeek = localDateKey(new Date(week.toMs - 1))
  const todayKey = localDateKey(now)
  // the share of the month's working days that fall by a given day
  const shareBy = (key: string) =>
    total > 0 ? monthKeys.filter((k) => k <= key).length / total : 0
  const byWeekEnd = shareBy(lastOfWeek)
  const byTonight = shareBy(todayKey)

  return sortedBySize(goals).map((g) => {
    const monthlyMs = g.minutes * MS_PER_MIN
    // what the month lacks to be on pace by then; the week's own hours are in
    // `monthMs` already, so they shrink this as much as they fill the bar
    const lacking = (share: number) => Math.max(0, monthlyMs * share - monthMs)
    return {
      id: g.id,
      label: g.label,
      weeklyMs: weekMs + lacking(byWeekEnd),
      byNowMs: weekMs + lacking(byTonight),
    }
  })
}
