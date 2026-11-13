// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { daysUntil, dueDayText, dueState, isDueDate, localDay } from './dueDate'

describe('due dates', () => {
  it('accepts only real days written YYYY-MM-DD', () => {
    expect(isDueDate('2026-11-14')).toBe(true)
    expect(isDueDate('2028-02-29')).toBe(true)
    for (const bad of [
      '2026-02-30',
      '2026-13-01',
      '2026-1-14',
      '14.11.2026',
      '',
      '2026-11-14T00:00',
    ])
      expect(isDueDate(bad), bad).toBe(false)
  })

  it('reads the local day, not the UTC one', () => {
    expect(localDay(new Date(2026, 10, 13, 23, 59))).toBe('2026-11-13')
    expect(localDay(new Date(2026, 0, 1, 0, 0))).toBe('2026-01-01')
  })

  it('counts whole days, across a month and a clock change', () => {
    expect(daysUntil('2026-11-13', '2026-11-13')).toBe(0)
    expect(daysUntil('2026-12-01', '2026-11-30')).toBe(1)
    expect(daysUntil('2026-11-12', '2026-11-13')).toBe(-1)
    expect(daysUntil('2026-10-26', '2026-10-24')).toBe(2)
  })

  it('says how a date relates to today', () => {
    const today = '2026-11-13'
    expect(dueState('2026-11-12', today)).toBe('overdue')
    expect(dueState('2026-11-13', today)).toBe('today')
    expect(dueState('2026-11-14', today)).toBe('tomorrow')
    expect(dueState('2026-11-19', today)).toBe('thisWeek')
    expect(dueState('2026-11-20', today)).toBe('later')
  })

  it('writes a weekday within the week, else day and month, and a year only when another', () => {
    const today = '2026-11-13' // a Friday
    expect(dueDayText('2026-11-16', 'en', today)).toBe('Monday')
    expect(dueDayText('2026-11-16', 'de', today)).toBe('Montag')
    expect(dueDayText('2026-11-30', 'en', today)).toBe('Nov 30')
    expect(dueDayText('2026-11-10', 'en', today)).toBe('Nov 10')
    expect(dueDayText('2027-01-05', 'en', today)).toBe('Jan 5, 2027')
  })
})
