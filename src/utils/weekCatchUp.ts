import type { ClientGoal } from '@/domain/types'
import { localDateKey } from './contributions'
import { monthPlan, weeklyTargetMinutes, type Range } from './workGoal'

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
 * gone, today included.
 */
export function plainWeekTargets(
  goals: ClientGoal[],
  days: { done: number; total: number },
): WeekTarget[] {
  return sortedBySize(goals).map((g) => {
    const weeklyMs = weeklyTargetMinutes(g.minutes) * MS_PER_MIN
    return {
      id: g.id,
      label: g.label,
      weeklyMs,
      byNowMs: days.total > 0 ? (weeklyMs * days.done) / days.total : null,
    }
  })
}

/**
 * Each goal as what this week has to reach for the month to make it: what the
 * week has done, plus the month plan's shares for today and the working days
 * left in this week. Weeks gone by without work make it bigger; weeks ahead
 * of the plan make it smaller. It holds still while you work today, as the
 * plan does. Days of the week in the next month are not part of this month's
 * plan, so they add nothing. "By now" is the end of today's share.
 */
export function catchUpWeekTargets(
  weekMs: number,
  monthMs: number,
  goals: ClientGoal[],
  working: ReadonlySet<string>,
  daily: ReadonlyMap<string, number> | undefined,
  now: Date,
  week: Range,
): WeekTarget[] {
  const inWeek = (dateKey: string) => {
    const at = new Date(`${dateKey}T00:00`).getTime()
    return at >= week.fromMs && at < week.toMs
  }
  return sortedBySize(goals).map((g) => {
    const plan = monthPlan(monthMs, g, working, daily, now)
    let restOfWeekMs = 0
    let todayMs = 0
    for (const d of plan.days) {
      if (d.planMs === null || !inWeek(d.dateKey)) continue
      restOfWeekMs += d.planMs
      if (d.isToday) todayMs = d.planMs
    }
    return {
      id: g.id,
      label: g.label,
      weeklyMs: weekMs + restOfWeekMs,
      byNowMs: weekMs + todayMs,
    }
  })
}
