// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { previousPeriod, resolveRange } from './range'

const local = (y: number, m: number, d: number) => new Date(y, m - 1, d).toISOString()
const now = new Date(2026, 10, 21, 15, 30) // Saturday, 21 November 2026

describe('resolveRange', () => {
  it.each([
    ['today', local(2026, 11, 21), local(2026, 11, 22)],
    ['thisWeek', local(2026, 11, 16), local(2026, 11, 23)],
    ['lastWeek', local(2026, 11, 9), local(2026, 11, 16)],
    ['thisMonth', local(2026, 11, 1), local(2026, 12, 1)],
    ['lastMonth', local(2026, 10, 1), local(2026, 11, 1)],
    ['last30Days', local(2026, 10, 23), local(2026, 11, 22)],
    ['last12Months', local(2025, 12, 1), local(2026, 12, 1)],
    ['lastYear', local(2025, 1, 1), local(2026, 1, 1)],
  ] as const)('%s', (preset, from, to) => {
    expect(resolveRange(preset, now, 'monday')).toEqual({ from, to })
  })

  it('starts the week on Sunday when the user does', () => {
    expect(resolveRange('thisWeek', now, 'sunday').from).toBe(local(2026, 11, 15))
  })

  it('takes the last n days, today included', () => {
    expect(resolveRange({ lastDays: 14 }, now, 'monday')).toEqual({
      from: local(2026, 11, 8),
      to: local(2026, 11, 22),
    })
  })

  it('takes the last n calendar months, this one included', () => {
    expect(resolveRange({ lastMonths: 6 }, now, 'monday')).toEqual({
      from: local(2026, 6, 1),
      to: local(2026, 12, 1),
    })
    // across a new year
    expect(resolveRange({ lastMonths: 13 }, now, 'monday').from).toBe(local(2025, 11, 1))
    expect(resolveRange({ lastMonths: 1 }, now, 'monday')).toEqual(
      resolveRange('thisMonth', now, 'monday'),
    )
  })

  it('moves the last n days along with the calendar', () => {
    const later = new Date(2026, 11, 3, 9, 0)
    expect(resolveRange({ lastDays: 1 }, later, 'monday')).toEqual(
      resolveRange('today', later, 'monday'),
    )
  })
})

describe('previousPeriod', () => {
  it('is the same length, right before', () => {
    const week = { from: local(2026, 11, 16), to: local(2026, 11, 23) }
    expect(previousPeriod(week)).toEqual({ from: local(2026, 11, 9), to: local(2026, 11, 16) })
  })
})
