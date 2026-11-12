// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { formatTimeOfDay } from './timeOfDay'

// 13:05 local, so the hour differs between the two cycles
const at = new Date(2026, 8, 21, 13, 5).toISOString()

describe('formatTimeOfDay', () => {
  it('forces 24-hour and 12-hour clocks', () => {
    expect(formatTimeOfDay(at, { hourCycle: 'h23', locale: 'en' })).toBe('13:05')
    expect(formatTimeOfDay(at, { hourCycle: 'h12', locale: 'en' })).toMatch(/^1:05\sPM$/)
    expect(formatTimeOfDay(at, { hourCycle: 'h12', locale: 'de' })).toMatch(/^1:05\sPM$/)
  })

  it('lets the locale decide when no cycle is given', () => {
    expect(formatTimeOfDay(at, { locale: 'de' })).toBe('13:05')
    expect(formatTimeOfDay(at, { locale: 'en' })).toMatch(/^1:05\sPM$/)
  })

  it('shows minutes with two digits', () => {
    const early = new Date(2026, 8, 21, 9, 7).toISOString()
    expect(formatTimeOfDay(early, { hourCycle: 'h23', locale: 'en' })).toBe('09:07')
  })
})
