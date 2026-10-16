import { describe, it, expect } from 'vitest'
import { defaultWorkingDays, monthDays, weekRange, weeklyTargetMinutes } from './workGoal'
import { catchUpWeekTargets, plainWeekTargets, weekWorkingDays } from './weekCatchUp'
import type { ClientGoal } from '@/domain/types'

const H = 3_600_000
const goal = (minutes: number): ClientGoal => ({
  id: `g${minutes}`,
  clientId: 'c1',
  label: '',
  minutes,
})
// 100 h a month
const G100 = goal(6000)

// Wed 2026-09-16: the week runs Mon 14 – Sun 20. From today to the month's
// end there are 11 working days (16–18, 21–25, 28–30).
const WED = new Date(2026, 8, 16, 10, 0)
const week = weekRange(WED, 'monday')
const working = defaultWorkingDays(monthDays(WED))

describe('catchUpWeekTargets', () => {
  it('asks this week for its share of what the month still needs, not one plain week', () => {
    // nothing done all month: two idle weeks behind, the week asks for more
    const [t] = catchUpWeekTargets(0, 0, [G100], working, new Map(), WED, week)
    expect(t.weeklyMs).toBeCloseTo((3 * 100 * H) / 11, -2)
    expect(t.weeklyMs).toBeGreaterThan(weeklyTargetMinutes(6000) * 60_000)
  })

  it('counts what this week has done towards its goal', () => {
    // 5 h on Monday: the month misses 95 h over the same 11 days
    const daily = new Map([['2026-09-14', 5 * H]])
    const [t] = catchUpWeekTargets(5 * H, 5 * H, [G100], working, daily, WED, week)
    expect(t.weeklyMs).toBeCloseTo(5 * H + (3 * 95 * H) / 11, -2)
  })

  it('holds still while you work today', () => {
    const before = catchUpWeekTargets(0, 0, [G100], working, new Map(), WED, week)[0]
    const daily = new Map([['2026-09-16', 2 * H]])
    const after = catchUpWeekTargets(2 * H, 2 * H, [G100], working, daily, WED, week)[0]
    expect(after.weeklyMs).toBeCloseTo(before.weeklyMs, -2)
  })

  it('puts "by now" at the end of today’s share', () => {
    const [t] = catchUpWeekTargets(0, 0, [G100], working, new Map(), WED, week)
    expect(t.byNowMs).toBeCloseTo((100 * H) / 11, -2)
  })

  it('asks nothing more once the month is reached', () => {
    const [t] = catchUpWeekTargets(4 * H, 100 * H, [G100], working, new Map(), WED, week)
    expect(t.weeklyMs).toBe(4 * H)
    expect(t.byNowMs).toBe(4 * H)
  })

  it('gives a bigger goal the bigger target, so the rungs keep their order', () => {
    const targets = catchUpWeekTargets(0, 0, [goal(9000), G100], working, new Map(), WED, week)
    expect(targets.map((t) => t.id)).toEqual(['g6000', 'g9000'])
    expect(targets[1].weeklyMs).toBeGreaterThan(targets[0].weeklyMs)
  })

  it('leaves out the days of a week that fall in the next month', () => {
    // Wed 30 Sep: the week runs into October, which this month's plan does not cover
    const lastDay = new Date(2026, 8, 30, 10, 0)
    const w = weekRange(lastDay, 'monday')
    const [t] = catchUpWeekTargets(0, 90 * H, [G100], working, new Map(), lastDay, w)
    expect(t.weeklyMs).toBeCloseTo(10 * H, -2)
  })
})

describe('weekWorkingDays', () => {
  it('counts the working days of the week, and those up to and including today', () => {
    expect(weekWorkingDays(week, working, WED)).toEqual({ done: 3, total: 5 })
  })

  it('takes a day the user switched off out of the count', () => {
    const fewer = new Set(working)
    fewer.delete('2026-09-18')
    expect(weekWorkingDays(week, fewer, WED)).toEqual({ done: 3, total: 4 })
  })

  it('counts Monday to Friday for days outside this month', () => {
    const lastDay = new Date(2026, 8, 30, 10, 0)
    expect(weekWorkingDays(weekRange(lastDay, 'monday'), working, lastDay)).toEqual({
      done: 3,
      total: 5,
    })
  })
})

describe('plainWeekTargets', () => {
  it('is the month spread evenly over its weeks, with "by now" at the share of days gone', () => {
    const [t] = plainWeekTargets([G100], { done: 3, total: 5 })
    const weekly = weeklyTargetMinutes(6000) * 60_000
    expect(t.weeklyMs).toBe(weekly)
    expect(t.byNowMs).toBeCloseTo((weekly * 3) / 5)
  })

  it('has no "by now" in a week without working days', () => {
    expect(plainWeekTargets([G100], { done: 0, total: 0 })[0].byNowMs).toBeNull()
  })
})
