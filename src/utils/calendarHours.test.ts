// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { visibleHours, DEFAULT_HOURS } from './calendarHours'

const ev = (start: Date, end: Date) => ({ taskId: 't', title: 'T', start, end })
const d = (day: number, h: number, m = 0) => new Date(2026, 9, day, h, m)
// Monday 26 to Sunday 1 November
const week = [d(26, 0), new Date(2026, 10, 1, 23, 59)] as const

describe('visibleHours', () => {
  it('shows 06:00 to 22:00 for work within them, as for a week without work', () => {
    const events = [ev(d(26, 9, 15), d(26, 11)), ev(d(28, 6), d(28, 22))]
    expect(visibleHours(events, ...week)).toEqual({ from: 6, to: 22 })
    expect(visibleHours([], ...week)).toEqual(DEFAULT_HOURS)
    expect(DEFAULT_HOURS).toEqual({ from: 6, to: 22 })
  })

  it('starts an hour before work that starts before 06:00', () => {
    expect(visibleHours([ev(d(27, 5), d(27, 7))], ...week)).toEqual({ from: 4, to: 22 })
    expect(visibleHours([ev(d(27, 5, 30), d(27, 7))], ...week)).toEqual({ from: 4, to: 22 })
  })

  it('ends an hour after work that ends after 22:00', () => {
    expect(visibleHours([ev(d(27, 21), d(27, 23))], ...week)).toEqual({ from: 6, to: 24 })
    expect(visibleHours([ev(d(27, 20), d(27, 22, 30))], ...week)).toEqual({ from: 6, to: 24 })
  })

  it('looks only at the week shown', () => {
    const events = [ev(d(19, 4), d(19, 6)), ev(d(27, 10), d(27, 12))]
    expect(visibleHours(events, ...week)).toEqual({ from: 6, to: 22 })
  })

  it('stays within the day', () => {
    const events = [ev(d(26, 0, 30), d(26, 2)), ev(d(27, 22), d(27, 23, 30))]
    expect(visibleHours(events, ...week)).toEqual({ from: 0, to: 24 })
  })

  it('reaches midnight for work that runs into the next day', () => {
    const events = [ev(d(27, 20), d(28, 1))]
    expect(visibleHours(events, ...week)).toEqual({ from: 6, to: 24 })
  })
})
