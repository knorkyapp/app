import { describe, it, expect } from 'vitest'
import { visibleHours, DEFAULT_HOURS } from './calendarHours'

const ev = (start: Date, end: Date) => ({ taskId: 't', title: 'T', start, end })
const d = (day: number, h: number, m = 0) => new Date(2026, 9, day, h, m)
// Monday 26 to Sunday 1 November
const week = [d(26, 0), new Date(2026, 10, 1, 23, 59)] as const

describe('visibleHours', () => {
  it('runs from an hour before the first start to an hour after the last end', () => {
    const events = [ev(d(26, 9, 15), d(26, 11)), ev(d(28, 13), d(28, 17, 40))]
    expect(visibleHours(events, ...week)).toEqual({ from: 8, to: 19 })
  })

  it('looks only at the week shown', () => {
    const events = [ev(d(19, 5), d(19, 6)), ev(d(27, 10), d(27, 12))]
    expect(visibleHours(events, ...week)).toEqual({ from: 9, to: 13 })
  })

  it('stays within the day', () => {
    const events = [ev(d(26, 0, 30), d(26, 2)), ev(d(27, 22), d(27, 23, 30))]
    expect(visibleHours(events, ...week)).toEqual({ from: 0, to: 24 })
  })

  it('reaches midnight for work that runs into the next day', () => {
    const events = [ev(d(27, 20), d(28, 1))]
    expect(visibleHours(events, ...week)).toEqual({ from: 19, to: 24 })
  })

  it('shows the usual hours for a week without work', () => {
    expect(visibleHours([], ...week)).toEqual(DEFAULT_HOURS)
  })
})
