// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { defaultWorkingDays, monthDays, weekRange, weeklyTargetMinutes } from './workGoal'
import {
  catchUpWeekTargets,
  monthPartOfWeek,
  plainWeekTargets,
  trackedOnDays,
  weekWorkingDays,
} from './weekCatchUp'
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

// Wed 2026-09-16: the week runs Mon 14 – Sun 20. September has 22 working
// days; 14 of them fall by the end of this week, 12 by the end of today.
const WED = new Date(2026, 8, 16, 10, 0)
const week = weekRange(WED, 'monday')
const working = defaultWorkingDays(monthDays(WED))
const dueByWeekEnd = (100 * H * 14) / 22
const dueByTonight = (100 * H * 12) / 22

describe('catchUpWeekTargets', () => {
  it('asks this week to bring the month back on pace by its end', () => {
    // nothing done all month: two idle weeks behind, the week owes all of it
    const [t] = catchUpWeekTargets(0, 0, [G100], working, WED, week)
    expect(t.weeklyMs).toBeCloseTo(dueByWeekEnd, -2)
    expect(t.weeklyMs).toBeGreaterThan(2 * weeklyTargetMinutes(6000) * 60_000)
  })

  it('asks less when earlier weeks did their part', () => {
    // 40 h in earlier weeks, 5 h this Monday
    const [t] = catchUpWeekTargets(5 * H, 45 * H, [G100], working, WED, week)
    expect(t.weeklyMs).toBeCloseTo(dueByWeekEnd - 40 * H, -2)
  })

  it('holds still while you work this week', () => {
    const before = catchUpWeekTargets(0, 0, [G100], working, WED, week)[0]
    const after = catchUpWeekTargets(2 * H, 2 * H, [G100], working, WED, week)[0]
    expect(after.weeklyMs).toBeCloseTo(before.weeklyMs, -2)
  })

  it('puts "by now" where the month should be by tonight', () => {
    const [t] = catchUpWeekTargets(0, 0, [G100], working, WED, week)
    expect(t.byNowMs).toBeCloseTo(dueByTonight, -2)
  })

  it('asks nothing more once the month is on pace', () => {
    const [t] = catchUpWeekTargets(4 * H, 100 * H, [G100], working, WED, week)
    expect(t.weeklyMs).toBe(4 * H)
    expect(t.byNowMs).toBe(4 * H)
  })

  it('takes a day the user switched off out of the pace', () => {
    // one working day fewer this week: 13 of 21 by its end
    const fewer = new Set(working)
    fewer.delete('2026-09-18')
    const [t] = catchUpWeekTargets(0, 0, [G100], fewer, WED, week)
    expect(t.weeklyMs).toBeCloseTo((100 * H * 13) / 21, -2)
  })

  it('gives a bigger goal the bigger target, so the rungs keep their order', () => {
    const targets = catchUpWeekTargets(0, 0, [goal(9000), G100], working, WED, week)
    expect(targets.map((t) => t.id)).toEqual(['g6000', 'g9000'])
    expect(targets[1].weeklyMs).toBeGreaterThan(targets[0].weeklyMs)
  })

  it('asks for the whole month when the week runs past its end', () => {
    // Wed 30 Sep: the week runs into October, so by its end the month is over
    const lastDay = new Date(2026, 8, 30, 10, 0)
    const w = weekRange(lastDay, 'monday')
    const [t] = catchUpWeekTargets(0, 90 * H, [G100], working, lastDay, w)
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

  it("asks only its share of a week cut at the month's edge", () => {
    // one working day of the week's five is in this month
    const [t] = plainWeekTargets([G100], { done: 1, total: 1 }, 1 / 5)
    const weekly = weeklyTargetMinutes(6000) * 60_000
    expect(t.weeklyMs).toBeCloseTo(weekly / 5)
    expect(t.byNowMs).toBeCloseTo(weekly / 5)
  })
})

describe('monthPartOfWeek', () => {
  it('keeps a week inside the month whole', () => {
    expect(monthPartOfWeek(week, WED)).toEqual(week)
  })

  it("ends a week at the month's last day", () => {
    // Mon 30 Nov 2026: the week runs to Sun 6 Dec, the month ends on the 30th
    const mon = new Date(2026, 10, 30, 10, 0)
    const part = monthPartOfWeek(weekRange(mon, 'monday'), mon)
    expect(part).toEqual({
      fromMs: new Date(2026, 10, 30).getTime(),
      toMs: new Date(2026, 11, 1).getTime(),
    })
  })

  it("starts a week at the month's first day", () => {
    // Wed 2 Dec 2026: the week began on Mon 30 Nov
    const wed = new Date(2026, 11, 2, 10, 0)
    expect(monthPartOfWeek(weekRange(wed, 'monday'), wed).fromMs).toBe(
      new Date(2026, 11, 1).getTime(),
    )
  })
})

describe('trackedOnDays', () => {
  it('adds up the days of the range only', () => {
    const daily = new Map([
      ['2026-11-29', 5 * H],
      ['2026-11-30', 3 * H],
      ['2026-12-01', 4 * H],
    ])
    const range = {
      fromMs: new Date(2026, 10, 30).getTime(),
      toMs: new Date(2026, 11, 1).getTime(),
    }
    expect(trackedOnDays(daily, range)).toBe(3 * H)
  })
})
