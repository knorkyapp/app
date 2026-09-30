import { describe, it, expect } from 'vitest'
import {
  millisecondsToTimeBreakdown,
  formatTimeBreakdown,
  strToFormat,
  valueToMillis,
} from './useResilientTimer'

describe('millisecondsToTimeBreakdown', () => {
  it('splits ms into h/m/s/ms and totals', () => {
    expect(millisecondsToTimeBreakdown(3_661_500)).toMatchObject({
      hours: 1,
      minutes: 1,
      seconds: 1,
      milliseconds: 500,
      totalMinutes: 61,
      totalSeconds: 3661,
    })
  })
})

describe('formatTimeBreakdown — hh:mm with blinking colon', () => {
  const cfg = { showHours: true, showSeconds: false, hoursPad: 1 }
  const at = (ms: number) => formatTimeBreakdown(millisecondsToTimeBreakdown(ms), cfg)

  it('shows H:MM without seconds at/over a minute', () => {
    expect(at(60_000)).toBe('0:01') // 1 minute
    expect(at(3_600_000)).toBe('1:00') // 1 hour, colon visible (ms=0)
    expect(at(5_400_000)).toBe('1:30')
  })

  it('blinks the colon: ":" for the first half-second, " " after', () => {
    expect(at(3_600_000 + 200)).toBe('1:00') // ms=200 -> colon
    expect(at(3_600_000 + 800)).toBe('1 00') // ms=800 -> space
  })

  it('shows the bare second count under a minute (upstream returns a number)', () => {
    expect(at(0)).toBe(0)
    expect(at(5_000)).toBe(5)
    expect(at(59_000)).toBe(59)
  })
})

describe('strToFormat / valueToMillis', () => {
  it("maps 'hh:mm' to hours-only, no seconds", () => {
    expect(strToFormat('hh:mm')).toMatchObject({ showHours: true, showSeconds: false })
  })
  it('converts units to milliseconds', () => {
    expect(valueToMillis(1, 'h')).toBe(3_600_000)
    expect(valueToMillis(2, 'm')).toBe(120_000)
    expect(valueToMillis(30, 's')).toBe(30_000)
  })
})
