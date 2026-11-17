import type { TimeEntry, ClientGoal } from '@/domain/types'
import type { WeekStart } from '@/utils/formatLocale'
import { startOfWeek } from '@/utils/week'
import { localDateKey } from './contributions'

/** Average weeks per month (52/12 ≈ 4.333). Monthly targets spread evenly across this. */
export const WEEKS_PER_MONTH = 52 / 12

const MS_PER_MIN = 60_000

/** A monthly target (minutes) as an even weekly pace (minutes). */
export function weeklyTargetMinutes(monthlyMinutes: number): number {
  return monthlyMinutes / WEEKS_PER_MONTH
}

export interface Range {
  fromMs: number
  toMs: number
}

/** Local 00:00 of the week's first day, to the next week's first day (exclusive). */
export function weekRange(now: Date, weekStart: WeekStart): Range {
  const first = startOfWeek(now, weekStart)
  const next = new Date(first)
  next.setDate(first.getDate() + 7)
  return { fromMs: first.getTime(), toMs: next.getTime() }
}

/** Monday-based week; kept for callers that have no setting in hand. */
export function isoWeekRange(now: Date): Range {
  return weekRange(now, 'monday')
}

/**
 * Local calendar day just before a range's exclusive end, at local midnight.
 * Built from `toMs`'s own local date fields rather than subtracting 24h, so
 * it lands on the right day across a spring-forward DST change too.
 */
export function lastDayOf(range: Range): Date {
  const to = new Date(range.toMs)
  return new Date(to.getFullYear(), to.getMonth(), to.getDate() - 1)
}

/** Local first-of-month 00:00 to first-of-next-month (exclusive). */
export function monthRange(now: Date): Range {
  const from = new Date(now.getFullYear(), now.getMonth(), 1)
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  return { fromMs: from.getTime(), toMs: to.getTime() }
}

/** Sum credited ms of FINISHED entries (kept tasks) whose start falls in `range`. */
export function finishedMsInRange(
  entries: TimeEntry[],
  keep: (taskId: string) => boolean,
  range: Range,
): number {
  let sum = 0
  for (const e of entries) {
    if (e.endTime === null || !keep(e.taskId)) continue
    const s = Date.parse(e.startTime)
    if (s < range.fromMs || s >= range.toMs) continue
    sum += e.durationMs
  }
  return sum
}

export type GoalZone = 'under-min' | 'on-track' | 'exceeded'

export interface GoalMarker {
  id: string
  /** Raw label; may be empty. The card supplies the "Goal {n}" fallback. */
  label: string
  /** This goal's weekly pace, in ms. */
  weeklyMs: number
  /** Position on the bar, 0..1. */
  frac: number
  reached: boolean
  remainingMs: number
}

export interface WeeklyGoal {
  trackedMs: number
  /** The largest goal's weekly ms; 0 when there are no goals. */
  scaleMaxMs: number
  fillFrac: number
  /** Ascending by target. */
  markers: GoalMarker[]
  reachedCount: number
  zone: GoalZone
}

export interface WorkGoalView {
  weekly: WeeklyGoal
  monthly: { trackedMs: number; targetsMs: number[] }
}

/**
 * The week's bar from its targets, smallest first: the fill, a marker per
 * target, and the zone the week is in. The bar scales to the largest target.
 */
export function weekGoalFrom(
  weekMs: number,
  targets: { id: string; label: string; weeklyMs: number }[],
): WeeklyGoal {
  const sorted = [...targets].sort((a, b) => a.weeklyMs - b.weeklyMs)
  const scaleMaxMs = sorted.length ? sorted[sorted.length - 1].weeklyMs : 0
  const fillFrac = scaleMaxMs > 0 ? Math.min(1, weekMs / scaleMaxMs) : 0

  const markers: GoalMarker[] = sorted.map((t) => ({
    id: t.id,
    label: t.label,
    weeklyMs: t.weeklyMs,
    frac: scaleMaxMs > 0 ? Math.min(1, t.weeklyMs / scaleMaxMs) : 0,
    reached: weekMs >= t.weeklyMs,
    remainingMs: Math.max(0, t.weeklyMs - weekMs),
  }))

  const reachedCount = markers.filter((m) => m.reached).length
  // A ladder with one rung has no middle: below your only goal is under-min,
  // meeting it is exceeded.
  let zone: GoalZone = 'on-track'
  if (markers.length > 0 && reachedCount === 0) zone = 'under-min'
  else if (markers.length > 0 && reachedCount === markers.length) zone = 'exceeded'

  return { trackedMs: weekMs, scaleMaxMs, fillFrac, markers, reachedCount, zone }
}

/**
 * Build the weekly/monthly goal view model. `weekMs`/`monthMs` are the already
 * aggregated tracked ms for the current ISO week / calendar month. `goals` are
 * the client's MONTHLY targets, each spread evenly over the month's weeks.
 */
export function computeWorkGoal(
  weekMs: number,
  monthMs: number,
  goals: ClientGoal[],
): WorkGoalView {
  const sorted = [...goals].sort((a, b) => a.minutes - b.minutes)
  const targets = sorted.map((g) => ({
    id: g.id,
    label: g.label,
    weeklyMs: weeklyTargetMinutes(g.minutes) * MS_PER_MIN,
  }))
  return {
    weekly: weekGoalFrom(weekMs, targets),
    monthly: { trackedMs: monthMs, targetsMs: sorted.map((g) => g.minutes * MS_PER_MIN) },
  }
}

export type DayGoalTier = 'none' | 'partial' | 'full' | 'over'

/** One day of the calendar month, whatever its role. */
export interface MonthDay {
  /** Local "YYYY-MM-DD". */
  dateKey: string
  /** Day-of-month number, 1-based. */
  dayOfMonth: number
  /** 0 = Mon … 6 = Sun. */
  weekday: number
  isWeekend: boolean
  /** Strictly before today. Today is neither past nor future — it is both. */
  isPast: boolean
  isToday: boolean
}

/** The month a date falls in, as "YYYY-MM": the key a month's picks are kept under. */
export function monthKeyOf(d: Date): string {
  return localDateKey(d).slice(0, 7)
}

/** A month's tracked time ("YYYY-MM"), from the per-day totals. */
export function trackedInMonth(
  daily: ReadonlyMap<string, number> | undefined,
  month: string,
): number {
  let sum = 0
  for (const [key, ms] of daily ?? []) if (key.startsWith(month)) sum += ms
  return sum
}

/**
 * Every day of the calendar month containing `month`, 1st → last, each one
 * past, today or ahead as seen from `now`. `month` defaults to `now`'s own.
 */
export function monthDays(now: Date, month: Date = now): MonthDay[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const nextMonth = new Date(month.getFullYear(), month.getMonth() + 1, 1)
  const todayKey = localDateKey(now)
  const days: MonthDay[] = []
  // local date arithmetic (DST-safe) rather than adding 86.4e6 ms per step
  for (const d = new Date(first); d < nextMonth; d.setDate(d.getDate() + 1)) {
    const dow = (d.getDay() + 6) % 7 // Mon=0 … Sun=6
    const dateKey = localDateKey(d)
    days.push({
      dateKey,
      dayOfMonth: d.getDate(),
      weekday: dow,
      isWeekend: dow === 5 || dow === 6,
      isPast: dateKey < todayKey, // "YYYY-MM-DD" sorts lexicographically
      isToday: dateKey === todayKey,
    })
  }
  return days
}

/** The selection a month starts from: every Mon–Fri, weekends off. */
export function defaultWorkingDays(days: MonthDay[]): Set<string> {
  return new Set(days.filter((d) => !d.isWeekend).map((d) => d.dateKey))
}

/** Tier a day's tracked time against the per-day norm it was measured against. */
export function dayTier(ms: number, normMs: number): DayGoalTier {
  if (ms <= 0 || normMs <= 0) return 'none'
  if (ms >= 2 * normMs) return 'over'
  if (ms >= normMs) return 'full'
  return 'partial'
}

export interface MonthPlanDay extends MonthDay {
  /** Is this one of the days the user counts as a working day? */
  isWorking: boolean
  /** Tracked ms on that day; 0 when nothing is known about it. */
  trackedMs: number
  /**
   * The share still to be done on this day — today and future working days
   * only. null for past days (history, not a plan) and non-working days.
   * Today's is its share less what is already tracked on it, never below 0.
   */
  planMs: number | null
  /** The own time the user set for this working day; null when the plan
   *  spreads the goal over it. */
  ownMs: number | null
  /**
   * The whole day's share, before anything tracked on it is taken off: its
   * own time, or else today's share as the day began, a future day's spread,
   * or a past day's norm. null for a day that is not a working day.
   */
  shareMs: number | null
  /** How the tracked time compares to the day's norm: its own time, or
   *  `normPerDayMs`; days already under way. */
  tier: DayGoalTier
}

export interface MonthPlan {
  /** The whole month, 1st → last. */
  days: MonthPlanDay[]
  /** Working days from today through month end, today included. */
  daysLeft: number
  /** Working days across the entire month. */
  workingDaysTotal: number
  /** The goal's monthly target, in ms; 0 without a goal. */
  monthlyMs: number
  /** max(0, target − tracked), in ms. */
  remainingMs: number
  /**
   * What each working day after today owes. Fixed when today starts: hours
   * logged today shrink today's share, not this one — unless today runs over
   * its share, when the surplus lightens the days ahead. With no day after
   * today it is what today still owes; 0 once reached or with no days left.
   */
  perDayMs: number
  /** What the month leaves each working day without an own time, spread
   *  evenly — the pace such a past day is judged by. */
  normPerDayMs: number
  /**
   * Today's share as the day began: what was missing at midnight, over the
   * working days from today on. 0 on a day off, and once the month is reached.
   */
  todayShareMs: number
  reached: boolean
}

/**
 * Spread what is still missing this month over the working days that remain,
 * and lay the whole month out around it. Today counts as remaining — hours can
 * still be logged until midnight — so its cell shows what is left to do rather
 * than what has been done. The spread is the one the day started with: what
 * was missing at midnight, over the days from today on. Today's hours are then
 * taken off today's share alone, so the days ahead hold still while you work.
 * Which days are working days is the caller's decision: `working` holds their
 * date keys. `month` picks another month to lay out; one gone by has no day
 * left to plan, only what was tracked and how each day measured up.
 */
export function monthPlan(
  monthMs: number,
  goal: ClientGoal | null,
  working: ReadonlySet<string>,
  daily: ReadonlyMap<string, number> | undefined,
  now: Date,
  month: Date = now,
  own: ReadonlyMap<string, number> = NO_OWN_TIMES,
): MonthPlan {
  const days = monthDays(now, month)
  const isWorking = (d: MonthDay) => working.has(d.dateKey)
  // a day off has no own time, whatever was stored for it
  const ownOf = (d: MonthDay) => (isWorking(d) ? (own.get(d.dateKey) ?? null) : null)
  const workingDaysTotal = days.filter(isWorking).length
  const ahead = days.filter((d) => !d.isPast && isWorking(d))
  const daysLeft = ahead.length

  const monthlyMs = goal ? goal.minutes * MS_PER_MIN : 0
  const remainingMs = Math.max(0, monthlyMs - monthMs)
  const reached = goal !== null && monthMs >= monthlyMs

  // The days with an own time ask for exactly that; the goal is spread over
  // the others. So is the month's norm: what the own times leave, evenly.
  const ownTotalMs = sum(days.map((d) => ownOf(d) ?? 0))
  const spreadDaysTotal = days.filter((d) => isWorking(d) && ownOf(d) === null).length
  const normPerDayMs =
    spreadDaysTotal > 0 ? Math.max(0, monthlyMs - ownTotalMs) / spreadDaysTotal : 0

  // Today's hours, when today is a working day. On a day off they still count
  // for the month, but there is no share of today's for them to come off.
  const today = days.find((d) => d.isToday)
  const todayOnDuty = today !== undefined && isWorking(today)
  const todayMs = todayOnDuty ? (daily?.get(today.dateKey) ?? 0) : 0
  const todayOwnMs = today ? ownOf(today) : null
  const after = ahead.filter((d) => !d.isToday)
  const ownAfterMs = sum(after.map((d) => ownOf(d) ?? 0))
  const spreadAfter = after.filter((d) => ownOf(d) === null).length
  // the share the day began with: its own time, or what was missing at
  // midnight beyond the own times ahead, over the days left to spread it on
  const startShareMs = !todayOnDuty
    ? 0
    : todayOwnMs !== null
      ? todayOwnMs
      : Math.max(0, monthlyMs - monthMs + todayMs - ownAfterMs) / (spreadAfter + 1)
  const todayLeftMs = todayOnDuty ? Math.max(0, startShareMs - todayMs) : 0
  // Whatever today and the own times ahead do not cover falls on the days
  // after today. While today is within its share this is the same spread the
  // day began with; once today runs over, the surplus lightens the days ahead.
  const perDayMs =
    spreadAfter > 0
      ? Math.max(0, remainingMs - todayLeftMs - ownAfterMs) / spreadAfter
      : todayLeftMs

  const planDays: MonthPlanDay[] = days.map((d) => {
    const onDuty = isWorking(d)
    const ownMs = ownOf(d)
    const trackedMs = daily?.get(d.dateKey) ?? 0
    const planMs = d.isPast || !onDuty ? null : d.isToday ? todayLeftMs : (ownMs ?? perDayMs)
    const shareMs = !onDuty
      ? null
      : (ownMs ?? (d.isToday ? startShareMs : d.isPast ? normPerDayMs : perDayMs))
    return {
      ...d,
      isWorking: onDuty,
      trackedMs,
      planMs,
      ownMs,
      shareMs,
      // Only a day that has started gets a verdict; one still ahead has
      // nothing to compare. Today qualifies — it has hours on it already,
      // even though it also still has a share to do.
      tier: d.isPast || d.isToday ? dayTier(trackedMs, ownMs ?? normPerDayMs) : 'none',
    }
  })

  return {
    days: planDays,
    daysLeft,
    workingDaysTotal,
    monthlyMs,
    remainingMs,
    perDayMs,
    normPerDayMs,
    todayShareMs: startShareMs,
    reached,
  }
}

const NO_OWN_TIMES: ReadonlyMap<string, number> = new Map()
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

/** One goal measured against today: has today's work covered its share? */
export interface TodayGoal {
  id: string
  /** Raw label; may be empty. The view supplies the "Goal {n}" fallback. */
  label: string
  /** Today's share of this goal (`MonthPlan.todayShareMs`). */
  shareMs: number
  /** Today's hours cover the share; always so when nothing is due today. */
  reached: boolean
}

/**
 * Each of a client's monthly goals, smallest first, as today's share of it —
 * the month plan's own spread, so the dashboard and this agree. `todayMs` is
 * part of `monthMs`. None on a day off: no share is due, so there is nothing
 * to show.
 */
export function todayGoals(
  monthMs: number,
  todayMs: number,
  goals: ClientGoal[],
  working: ReadonlySet<string>,
  now: Date,
  own?: ReadonlyMap<string, number>,
): TodayGoal[] {
  const todayKey = localDateKey(now)
  if (!working.has(todayKey)) return []
  const daily = new Map([[todayKey, todayMs]])
  return [...goals]
    .sort((a, b) => a.minutes - b.minutes)
    .map((g) => {
      const { todayShareMs } = monthPlan(monthMs, g, working, daily, now, now, own)
      return { id: g.id, label: g.label, shareMs: todayShareMs, reached: todayMs >= todayShareMs }
    })
}

/** Did this day carry its share — the even pace the month is judged by? */
export function metDayShare(tier: DayGoalTier): boolean {
  return tier === 'full' || tier === 'over'
}
