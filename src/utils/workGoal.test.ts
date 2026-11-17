// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  WEEKS_PER_MONTH,
  weeklyTargetMinutes,
  weekRange,
  isoWeekRange,
  monthRange,
  finishedMsInRange,
  computeWorkGoal,
  monthDays,
  monthKeyOf,
  trackedInMonth,
  defaultWorkingDays,
  dayTier,
  monthPlan,
  metDayShare,
  lastDayOf,
  todayGoals,
} from './workGoal'
import type { TimeEntry, ClientGoal } from '@/domain/types'

const H = 3_600_000

function entry(over: Partial<TimeEntry> & { startTime: string }): TimeEntry {
  return {
    id: Math.random().toString(36),
    taskId: 't1',
    note: '',
    endTime: null,
    durationMs: 0,
    createdAt: over.startTime,
    updatedAt: over.startTime,
    deletedAt: null,
    ownerDeviceId: null,
    heartbeatAt: null,
    ...over,
  }
}

describe('weeklyTargetMinutes', () => {
  it('spreads a monthly total across 52/12 weeks', () => {
    expect(WEEKS_PER_MONTH).toBeCloseTo(4.3333, 3)
    expect(weeklyTargetMinutes(3600)).toBeCloseTo(3600 / (52 / 12), 3) // 60h/mo -> ~13.85h/wk
  })
})

describe('weekRange', () => {
  it('spans the local week from its first day per the setting', () => {
    const wed = new Date(2026, 8, 23, 12, 0)
    expect(weekRange(wed, 'monday')).toEqual({
      fromMs: new Date(2026, 8, 21).getTime(),
      toMs: new Date(2026, 8, 28).getTime(),
    })
    expect(weekRange(wed, 'sunday')).toEqual({
      fromMs: new Date(2026, 8, 20).getTime(),
      toMs: new Date(2026, 8, 27).getTime(),
    })
  })
})

describe('isoWeekRange', () => {
  it('spans local Monday 00:00 to the next Monday', () => {
    const wed = new Date(2026, 6, 8, 15, 0, 0) // Wed 2026-07-08
    const { fromMs, toMs } = isoWeekRange(wed)
    expect(new Date(fromMs).getDay()).toBe(1) // Monday
    expect(new Date(fromMs).getDate()).toBe(6) // Mon 2026-07-06
    expect(toMs - fromMs).toBe(7 * 24 * H)
  })
  it('handles a Sunday (still the same Mon–Mon week)', () => {
    const sun = new Date(2026, 6, 12, 10, 0, 0) // Sun 2026-07-12
    expect(new Date(isoWeekRange(sun).fromMs).getDate()).toBe(6) // Mon 2026-07-06
  })
})

describe('lastDayOf', () => {
  it('steps back one calendar day from the range end, across the spring-forward DST change', () => {
    // 2026-03-29 is the night clocks jump forward; the range end (toMs) is
    // local midnight of the following Monday, 2026-03-30
    const range = weekRange(new Date(2026, 2, 25), 'monday') // Wed, week of 2026-03-23..29
    expect(lastDayOf(range)).toEqual(new Date(2026, 2, 29))
  })
})

describe('monthRange', () => {
  it('spans first-of-month to first-of-next-month', () => {
    const { fromMs, toMs } = monthRange(new Date(2026, 6, 20))
    expect(new Date(fromMs).getDate()).toBe(1)
    expect(new Date(fromMs).getMonth()).toBe(6)
    expect(new Date(toMs).getMonth()).toBe(7)
  })
})

describe('finishedMsInRange', () => {
  const range = isoWeekRange(new Date(2026, 6, 8))
  it('sums finished entries in range for kept tasks only', () => {
    const entries = [
      entry({
        startTime: new Date(2026, 6, 7, 9).toISOString(),
        endTime: new Date(2026, 6, 7, 11).toISOString(),
        durationMs: 2 * H,
      }),
      entry({
        startTime: new Date(2026, 6, 1, 9).toISOString(),
        endTime: new Date(2026, 6, 1, 10).toISOString(),
        durationMs: 1 * H,
      }), // before the week
      entry({
        startTime: new Date(2026, 6, 8, 9).toISOString(),
        taskId: 'other',
        endTime: new Date(2026, 6, 8, 10).toISOString(),
        durationMs: 1 * H,
      }), // filtered out
      entry({ startTime: new Date(2026, 6, 8, 9).toISOString() }), // running (endTime null) — ignored here
    ]
    const keep = (id: string) => id === 't1'
    expect(finishedMsInRange(entries, keep, range)).toBe(2 * H)
  })
})

const goal = (minutes: number, label = ''): ClientGoal => ({
  id: `g${minutes}`,
  clientId: 'c1',
  label,
  minutes,
})

describe('computeWorkGoal', () => {
  const two = [goal(3600, 'Minimum'), goal(4800, 'Desired')] // 60h / 80h per month

  it('scales the bar to the largest goal', () => {
    const v = computeWorkGoal(5 * H, 20 * H, two)
    expect(v.weekly.scaleMaxMs).toBeCloseTo(weeklyTargetMinutes(4800) * 60_000, 0)
    expect(v.weekly.markers).toHaveLength(2)
    expect(v.weekly.markers[1].frac).toBe(1)
    expect(v.weekly.markers[0].frac).toBeCloseTo(3600 / 4800, 5)
  })

  it('is under-min below every goal', () => {
    const v = computeWorkGoal(5 * H, 20 * H, two)
    expect(v.weekly.zone).toBe('under-min')
    expect(v.weekly.reachedCount).toBe(0)
    expect(v.weekly.markers.every((m) => !m.reached)).toBe(true)
  })

  it('is on-track between the first and last goal', () => {
    const v = computeWorkGoal(15 * H, 40 * H, two)
    expect(v.weekly.zone).toBe('on-track')
    expect(v.weekly.reachedCount).toBe(1)
    expect(v.weekly.markers[0].reached).toBe(true)
    expect(v.weekly.markers[0].remainingMs).toBe(0)
    expect(v.weekly.markers[1].remainingMs).toBeGreaterThan(0)
  })

  it('is exceeded once every goal is met, and clamps the fill', () => {
    const v = computeWorkGoal(20 * H, 60 * H, two)
    expect(v.weekly.zone).toBe('exceeded')
    expect(v.weekly.reachedCount).toBe(2)
    expect(v.weekly.fillFrac).toBe(1)
  })

  it('handles a single goal: below is under-min, at or above is exceeded', () => {
    const one = [goal(3600)]
    expect(computeWorkGoal(5 * H, 20 * H, one).weekly.zone).toBe('under-min')
    const met = computeWorkGoal(20 * H, 60 * H, one)
    expect(met.weekly.zone).toBe('exceeded')
    expect(met.weekly.markers[0].frac).toBe(1)
  })

  it('handles three goals', () => {
    const v = computeWorkGoal(15 * H, 40 * H, [goal(3600), goal(4800), goal(7200)])
    expect(v.weekly.markers).toHaveLength(3)
    expect(v.weekly.reachedCount).toBe(1)
    expect(v.weekly.zone).toBe('on-track')
    expect(v.weekly.scaleMaxMs).toBeCloseTo(weeklyTargetMinutes(7200) * 60_000, 0)
  })

  it('sorts unsorted input rather than trusting the caller', () => {
    const v = computeWorkGoal(0, 0, [goal(7200), goal(3600)])
    expect(v.weekly.markers.map((m) => m.weeklyMs / 60_000)).toEqual([
      weeklyTargetMinutes(3600),
      weeklyTargetMinutes(7200),
    ])
  })

  it('survives an empty goal list without dividing by zero', () => {
    const v = computeWorkGoal(5 * H, 20 * H, [])
    expect(v.weekly.scaleMaxMs).toBe(0)
    expect(v.weekly.fillFrac).toBe(0)
    expect(v.weekly.markers).toEqual([])
    expect(v.weekly.reachedCount).toBe(0)
  })

  it('reports monthly targets unscaled, next to monthly tracked', () => {
    const v = computeWorkGoal(5 * H, 20 * H, two)
    expect(v.monthly.trackedMs).toBe(20 * H)
    expect(v.monthly.targetsMs).toEqual([3600 * 60_000, 4800 * 60_000])
  })
})

describe('monthDays', () => {
  // Mon 2026-07-20; July 2026 starts on a Wednesday and has 31 days
  const now = new Date(2026, 6, 20)

  it('lists the whole month, 1st to last', () => {
    const days = monthDays(now)
    expect(days).toHaveLength(31)
    expect(days[0]).toEqual({
      dateKey: '2026-07-01',
      dayOfMonth: 1,
      weekday: 2, // Wednesday
      isWeekend: false,
      isPast: true,
      isToday: false,
    })
    expect(days[30]).toMatchObject({ dateKey: '2026-07-31', dayOfMonth: 31, weekday: 4 })
  })

  it('splits the month at today, which is neither past nor future', () => {
    const days = monthDays(now)
    expect(days.filter((d) => d.isPast)).toHaveLength(19) // 1st … 19th
    expect(days.filter((d) => d.isToday).map((d) => d.dateKey)).toEqual(['2026-07-20'])
    expect(days.find((d) => d.dateKey === '2026-07-20')?.isPast).toBe(false)
  })

  it('flags Saturdays and Sundays', () => {
    const weekend = monthDays(now).filter((d) => d.isWeekend)
    expect(weekend.map((d) => d.dayOfMonth)).toEqual([4, 5, 11, 12, 18, 19, 25, 26])
  })

  it('lists another month when asked, judged from today', () => {
    // from 20 July, June is all history and September all ahead
    const june = monthDays(now, new Date(2026, 5, 15))
    expect(june).toHaveLength(30)
    expect(june.every((d) => d.isPast && !d.isToday)).toBe(true)
    const september = monthDays(now, new Date(2026, 8, 1))
    expect(september.every((d) => !d.isPast && !d.isToday)).toBe(true)
  })
})

describe('defaultWorkingDays', () => {
  it('starts from Mon–Fri and leaves weekends out', () => {
    const days = monthDays(new Date(2026, 6, 20))
    const working = defaultWorkingDays(days)
    expect(working.size).toBe(23) // 31 days − 8 weekend days
    expect(working.has('2026-07-20')).toBe(true)
    expect(working.has('2026-07-25')).toBe(false)
  })
})

describe('dayTier', () => {
  it('grades tracked time against the per-day norm', () => {
    expect(dayTier(0, 4 * H)).toBe('none')
    expect(dayTier(2 * H, 4 * H)).toBe('partial')
    expect(dayTier(4 * H, 4 * H)).toBe('full')
    expect(dayTier(8 * H, 4 * H)).toBe('over')
  })

  it('grades nothing without a norm', () => {
    expect(dayTier(5 * H, 0)).toBe('none')
  })
})

describe('monthPlan', () => {
  // Mon 2026-07-20, 12 days left in the month (Sat 25 + Sun 26 are the weekend)
  const now = new Date(2026, 6, 20)
  const all = defaultWorkingDays(monthDays(now))
  const everyDay = new Set(monthDays(now).map((d) => d.dateKey))

  it('counts only the working days that are still ahead', () => {
    const plan = monthPlan(0, null, all, undefined, now)
    expect(plan.daysLeft).toBe(10) // Mon–Fri twice: 07-20…24, 07-27…31
    expect(plan.workingDaysTotal).toBe(23)
  })

  it('counts every remaining day when every day is a working day', () => {
    expect(monthPlan(0, null, everyDay, undefined, now).daysLeft).toBe(12)
  })

  it('covers the whole month, not just what is left', () => {
    const plan = monthPlan(0, goal(1800), all, undefined, now)
    expect(plan.days).toHaveLength(31)
    expect(plan.days[0].dateKey).toBe('2026-07-01')
    expect(plan.days.at(-1)?.dateKey).toBe('2026-07-31')
  })

  it('spreads what is missing over the working days left', () => {
    // 10 h tracked, 30 h minimum -> 20 h over the 10 remaining workdays
    const plan = monthPlan(10 * H, goal(1800, 'Minimum'), all, undefined, now)
    expect(plan.remainingMs).toBe(20 * H)
    expect(plan.perDayMs).toBeCloseTo((20 * H) / 10, 0)
    expect(plan.reached).toBe(false)
  })

  it('raises the per-day share when working days are switched off', () => {
    const fewer = new Set(all)
    fewer.delete('2026-07-21')
    fewer.delete('2026-07-22')
    const plan = monthPlan(10 * H, goal(1800), fewer, undefined, now)
    expect(plan.daysLeft).toBe(8)
    expect(plan.perDayMs).toBeCloseTo((20 * H) / 8, 0)
  })

  it('plans today and the working days ahead, never the past', () => {
    const plan = monthPlan(10 * H, goal(1800), all, undefined, now)
    const at = (key: string) => plan.days.find((d) => d.dateKey === key)
    expect(at('2026-07-19')?.planMs).toBeNull() // past
    expect(at('2026-07-20')?.planMs).toBeCloseTo(plan.perDayMs, 0) // today counts
    expect(at('2026-07-21')?.planMs).toBeCloseTo(plan.perDayMs, 0)
    expect(at('2026-07-25')?.planMs).toBeNull() // weekend, not selected
  })

  it('reports tracked time on past days and tiers it against the even pace', () => {
    // 23 working days, 46 h target -> a 2 h/day norm
    const daily = new Map([
      ['2026-07-01', 2 * H], // exactly the norm
      ['2026-07-02', 1 * H], // short
      ['2026-07-03', 4 * H], // double
    ])
    const plan = monthPlan(7 * H, goal(46 * 60), all, daily, now)
    expect(plan.normPerDayMs).toBeCloseTo((46 * H) / 23, 0)
    const at = (key: string) => plan.days.find((d) => d.dateKey === key)
    expect(at('2026-07-01')).toMatchObject({ trackedMs: 2 * H, tier: 'full' })
    expect(at('2026-07-02')).toMatchObject({ trackedMs: 1 * H, tier: 'partial' })
    expect(at('2026-07-03')).toMatchObject({ trackedMs: 4 * H, tier: 'over' })
    expect(at('2026-07-06')).toMatchObject({ trackedMs: 0, tier: 'none' })
  })

  it('keeps tracked time on a past day that is not a working day', () => {
    const daily = new Map([['2026-07-04', 3 * H]]) // a Saturday
    const plan = monthPlan(3 * H, goal(1800), all, daily, now)
    const sat = plan.days.find((d) => d.dateKey === '2026-07-04')
    expect(sat).toMatchObject({ isWorking: false, trackedMs: 3 * H })
  })

  it('judges today too — it has hours on it already', () => {
    // 23 working days against 46 h -> a 2 h/day norm; 2 h logged today is full
    const daily = new Map([['2026-07-20', 2 * H]])
    const plan = monthPlan(2 * H, goal(46 * 60), all, daily, now)
    const today = plan.days.find((d) => d.isToday)
    expect(today).toMatchObject({ trackedMs: 2 * H, tier: 'full' })
    // ...and still carries what is left of its share: 46 h over 10 days is
    // 4:36 a day, and 2 h of today's are already done
    expect(plan.perDayMs).toBeCloseTo((46 * H) / 10, 0)
    expect(today?.planMs).toBeCloseTo((46 * H) / 10 - 2 * H, 0)
  })

  it("does not lower tomorrow's share while today is being worked", () => {
    // the plan is fixed when the day starts; hours logged today eat into
    // today's share, not into every other day's
    const before = monthPlan(10 * H, goal(1800), all, undefined, now)
    const daily = new Map([['2026-07-20', 1 * H]])
    const during = monthPlan(11 * H, goal(1800), all, daily, now)
    expect(during.perDayMs).toBeCloseTo(before.perDayMs, 0)
    expect(during.days.find((d) => d.dateKey === '2026-07-21')?.planMs).toBeCloseTo(
      before.perDayMs,
      0,
    )
    expect(during.days.find((d) => d.isToday)?.planMs).toBeCloseTo(before.perDayMs - 1 * H, 0)
  })

  it('never asks for negative time today, and passes the surplus on', () => {
    // 20 h missing over 10 days is 2 h a day; 5 h today is 3 h more than that
    const daily = new Map([['2026-07-20', 5 * H]])
    const plan = monthPlan(15 * H, goal(1800), all, daily, now)
    expect(plan.days.find((d) => d.isToday)?.planMs).toBe(0)
    // the 15 h still missing now fall on the 9 days after today
    expect(plan.perDayMs).toBeCloseTo((15 * H) / 9, 0)
    expect(plan.days.find((d) => d.dateKey === '2026-07-21')?.planMs).toBeCloseTo((15 * H) / 9, 0)
  })

  it('leaves the plan alone when today is a day off', () => {
    // hours on a free day count for the month, but are not a share to finish
    const off = new Set(all)
    off.delete('2026-07-20')
    const daily = new Map([['2026-07-20', 3 * H]])
    const plan = monthPlan(13 * H, goal(1800), off, daily, now)
    expect(plan.daysLeft).toBe(9)
    expect(plan.days.find((d) => d.isToday)?.planMs).toBeNull()
    expect(plan.perDayMs).toBeCloseTo((17 * H) / 9, 0)
  })

  it('never judges a day that has not happened yet', () => {
    const daily = new Map([['2026-07-30', 9 * H]]) // nonsense, but it must not tier
    const plan = monthPlan(0, goal(1800), all, daily, now)
    expect(plan.days.find((d) => d.dateKey === '2026-07-30')?.tier).toBe('none')
  })

  it('marks a reached goal as zero spread', () => {
    const plan = monthPlan(30 * H, goal(1800, 'Minimum'), all, undefined, now)
    expect(plan.reached).toBe(true)
    expect(plan.remainingMs).toBe(0)
    expect(plan.perDayMs).toBe(0)
  })

  it('on the last day of the month one working day remains', () => {
    const last = new Date(2026, 6, 31) // a Friday
    const plan = monthPlan(0, goal(60), defaultWorkingDays(monthDays(last)), undefined, last)
    expect(plan.daysLeft).toBe(1)
    expect(plan.perDayMs).toBe(1 * H)
  })

  it('does not divide by zero when every remaining day is switched off', () => {
    const none = new Set<string>()
    const plan = monthPlan(0, goal(1800), none, undefined, now)
    expect(plan.daysLeft).toBe(0)
    expect(plan.perDayMs).toBe(0)
    expect(plan.normPerDayMs).toBe(0)
    expect(plan.days.every((d) => d.planMs === null)).toBe(true)
  })

  it('has nothing to plan without a goal', () => {
    const plan = monthPlan(10 * H, null, all, undefined, now)
    expect(plan.monthlyMs).toBe(0)
    expect(plan.remainingMs).toBe(0)
    expect(plan.reached).toBe(false)
  })

  describe('for a month gone by', () => {
    // looking back from 20 July at June 2026: 30 days, 22 of them Mon–Fri
    const june = new Date(2026, 5, 1)
    const juneWorking = defaultWorkingDays(monthDays(now, june))

    it('lays out that month, every day of it history', () => {
      const plan = monthPlan(0, goal(1800), juneWorking, undefined, now, june)
      expect(plan.days).toHaveLength(30)
      expect(plan.days[0].dateKey).toBe('2026-06-01')
      expect(plan.days.every((d) => d.isPast && !d.isToday)).toBe(true)
    })

    it('has nothing left to plan, only what was missed', () => {
      const plan = monthPlan(10 * H, goal(1800), juneWorking, undefined, now, june)
      expect(plan.daysLeft).toBe(0)
      expect(plan.perDayMs).toBe(0)
      expect(plan.todayShareMs).toBe(0)
      expect(plan.days.every((d) => d.planMs === null)).toBe(true)
      expect(plan.remainingMs).toBe(20 * H)
    })

    it('grades each day against that month’s even pace', () => {
      // 30 h over 22 working days
      const daily = new Map([['2026-06-02', 3 * H]])
      const plan = monthPlan(3 * H, goal(1800), juneWorking, daily, now, june)
      expect(plan.normPerDayMs).toBeCloseTo((30 * H) / 22)
      expect(plan.days.find((d) => d.dateKey === '2026-06-02')?.tier).toBe('over')
    })
  })
})

describe('monthKeyOf', () => {
  it('names the month a date falls in, as "YYYY-MM"', () => {
    expect(monthKeyOf(new Date(2026, 0, 31, 23, 59))).toBe('2026-01')
    expect(monthKeyOf(new Date(2026, 9, 1))).toBe('2026-10')
  })
})

describe('trackedInMonth', () => {
  it('adds up the days of one month and leaves the others out', () => {
    const daily = new Map([
      ['2026-05-31', 9 * H],
      ['2026-06-01', 2 * H],
      ['2026-06-30', 3 * H],
      ['2026-07-01', 7 * H],
    ])
    expect(trackedInMonth(daily, '2026-06')).toBe(5 * H)
    expect(trackedInMonth(undefined, '2026-06')).toBe(0)
  })
})

describe('metDayShare', () => {
  it('counts a day that made its pace, or beat it', () => {
    expect(metDayShare('full')).toBe(true)
    expect(metDayShare('over')).toBe(true)
  })

  it('does not count a short day, or one with nothing on it', () => {
    expect(metDayShare('partial')).toBe(false)
    expect(metDayShare('none')).toBe(false)
  })
})

describe('monthPlan with own times', () => {
  // Mon 2026-07-20: 10 working days from today on, today included; 30 h goal,
  // 10 h done, so 20 h are missing
  const now = new Date(2026, 6, 20)
  const all = defaultWorkingDays(monthDays(now))
  const at = (plan: ReturnType<typeof monthPlan>, key: string) =>
    plan.days.find((d) => d.dateKey === key)!

  it('gives a day its own time, and spreads the rest over the other days', () => {
    const own = new Map([['2026-07-21', 5 * H]])
    const plan = monthPlan(10 * H, goal(1800), all, undefined, now, now, own)
    expect(at(plan, '2026-07-21').planMs).toBe(5 * H)
    expect(at(plan, '2026-07-21').ownMs).toBe(5 * H)
    // 15 h over the 9 other days, today among them
    expect(at(plan, '2026-07-20').planMs).toBeCloseTo((15 * H) / 9, 0)
    expect(plan.perDayMs).toBeCloseTo((15 * H) / 9, 0)
    expect(at(plan, '2026-07-22').planMs).toBeCloseTo((15 * H) / 9, 0)
    expect(at(plan, '2026-07-22').ownMs).toBeNull()
  })

  it('gives today its own time, less what it already has', () => {
    const own = new Map([['2026-07-20', 4 * H]])
    const daily = new Map([['2026-07-20', 1 * H]])
    const plan = monthPlan(10 * H, goal(1800), all, daily, now, now, own)
    expect(plan.todayShareMs).toBe(4 * H)
    expect(at(plan, '2026-07-20').planMs).toBe(3 * H)
    // 20 h missing, 3 h of it still today: 17 h over the 9 days after it
    expect(plan.perDayMs).toBeCloseTo((17 * H) / 9, 0)
  })

  it('keeps own times that ask for more than is missing, and spares the other days', () => {
    const own = new Map([
      ['2026-07-21', 12 * H],
      ['2026-07-22', 12 * H],
    ])
    const plan = monthPlan(10 * H, goal(1800), all, undefined, now, now, own)
    expect(at(plan, '2026-07-21').planMs).toBe(12 * H)
    expect(at(plan, '2026-07-23').planMs).toBe(0)
    expect(plan.todayShareMs).toBe(0)
  })

  it('judges a past day by its own time, the others by what the rest leaves them', () => {
    // 1 h set for the 1st, which got 1 h; the other 22 days share 29 h
    const own = new Map([['2026-07-01', 1 * H]])
    const daily = new Map([
      ['2026-07-01', 1 * H],
      ['2026-07-02', 1 * H],
    ])
    const plan = monthPlan(2 * H, goal(1800), all, daily, now, now, own)
    expect(at(plan, '2026-07-01').tier).toBe(dayTier(1 * H, 1 * H))
    expect(at(plan, '2026-07-02').tier).toBe(dayTier(1 * H, (29 * H) / 22))
    expect(plan.normPerDayMs).toBeCloseTo((29 * H) / 22, 0)
  })

  it('gives each working day its whole share, before what is tracked on it', () => {
    // 20 h missing over the 10 days from today on: 2 h each. Today has 3 h
    // on it already, so 0 is left of it, but its whole share stays 2 h.
    const daily = new Map([
      ['2026-07-01', 1 * H],
      ['2026-07-20', 3 * H],
    ])
    const own = new Map([['2026-07-22', 5 * H]])
    const plan = monthPlan(13 * H, goal(1800), all, daily, now, now, own)
    expect(at(plan, '2026-07-20').planMs).toBe(0)
    // 20 h, less the 5 h set for the 22nd, over today and the 8 other days
    expect(at(plan, '2026-07-20').shareMs).toBeCloseTo((15 * H) / 9, 0)
    expect(at(plan, '2026-07-22').shareMs).toBe(5 * H)
    expect(at(plan, '2026-07-21').shareMs).toBe(plan.perDayMs)
    // a past day: the month's norm
    expect(at(plan, '2026-07-01').shareMs).toBe(plan.normPerDayMs)
    // a weekend day is no working day
    expect(at(plan, '2026-07-25').shareMs).toBeNull()
  })

  it('leaves the plan as it was without own times', () => {
    const plain = monthPlan(10 * H, goal(1800), all, undefined, now)
    const none = monthPlan(10 * H, goal(1800), all, undefined, now, now, new Map())
    expect(none).toEqual(plain)
  })
})

describe('todayGoals', () => {
  // Mon 2026-07-20: 10 working days from today on, today included
  const now = new Date(2026, 6, 20)
  const all = defaultWorkingDays(monthDays(now))

  it('gives each goal, smallest first, the share today began with', () => {
    // 10 h this month, 2 h of it today: 8 h were done at midnight. The 30 h
    // goal then owed 22 h over 10 days; the 60 h goal 52 h.
    const goals = todayGoals(10 * H, 2 * H, [goal(3600, 'Max'), goal(1800, 'Min')], all, now)
    expect(goals.map((g) => g.label)).toEqual(['Min', 'Max'])
    expect(goals[0].shareMs).toBeCloseTo(2.2 * H, 0)
    expect(goals[1].shareMs).toBeCloseTo(5.2 * H, 0)
    expect(goals.map((g) => g.reached)).toEqual([false, false])
  })

  it('fills a goal once today covers its share, and only that one', () => {
    const goals = todayGoals(11 * H, 3 * H, [goal(1800), goal(3600)], all, now)
    expect(goals.map((g) => g.reached)).toEqual([true, false])
  })

  it('gives today its own time for every goal', () => {
    const own = new Map([['2026-07-20', 3 * H]])
    const goals = todayGoals(10 * H, 2 * H, [goal(1800), goal(3600)], all, now, own)
    expect(goals.map((g) => g.shareMs)).toEqual([3 * H, 3 * H])
    expect(goals.map((g) => g.reached)).toEqual([false, false])
  })

  it('agrees with the month plan on what today still owes', () => {
    const g = goal(1800)
    const [today] = todayGoals(10 * H, 2 * H, [g], all, now)
    const daily = new Map([['2026-07-20', 2 * H]])
    const plan = monthPlan(10 * H, g, all, daily, now)
    expect(today.shareMs - 2 * H).toBeCloseTo(plan.days.find((d) => d.isToday)!.planMs!, 0)
  })

  it('has no goals to show on a day off', () => {
    const offToday = new Set(all)
    offToday.delete('2026-07-20')
    expect(todayGoals(10 * H, 2 * H, [goal(1800), goal(3600)], offToday, now)).toEqual([])
  })

  it('owes nothing once the month is reached', () => {
    expect(todayGoals(31 * H, 0, [goal(1800)], all, now)[0]).toMatchObject({
      shareMs: 0,
      reached: true,
    })
  })
})
