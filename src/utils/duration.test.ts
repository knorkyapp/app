// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  millisecondsToTimeBreakdown,
  formatBlinkingClock,
  formatClock,
  formatClockHM,
  formatDecimalHours,
  formatDuration,
  formatHoursMinutes,
  formatHoursMinutesSeconds,
  calcElapsedMs,
  parseDurationInput,
} from './duration'

const H = 3_600_000

describe('millisecondsToTimeBreakdown', () => {
  it('breaks down a duration into h/m/s', () => {
    const b = millisecondsToTimeBreakdown(3_661_000) // 1h 1m 1s
    expect(b.hours).toBe(1)
    expect(b.minutes).toBe(1)
    expect(b.seconds).toBe(1)
    expect(b.totalSeconds).toBe(3661)
  })

  it('handles zero', () => {
    const b = millisecondsToTimeBreakdown(0)
    expect(b).toMatchObject({ hours: 0, minutes: 0, seconds: 0, totalSeconds: 0 })
  })

  it('keeps the milliseconds and totals', () => {
    expect(millisecondsToTimeBreakdown(3_661_500)).toMatchObject({
      milliseconds: 500,
      totalMinutes: 61,
      totalMilliseconds: 3_661_500,
    })
  })

  it('clamps a negative duration to zero', () => {
    expect(millisecondsToTimeBreakdown(-5_000)).toMatchObject({ seconds: 0, totalMilliseconds: 0 })
  })
})

describe('formatBlinkingClock', () => {
  it('shows H:MM without seconds', () => {
    expect(formatBlinkingClock(60_000)).toBe('0:01')
    expect(formatBlinkingClock(H)).toBe('1:00')
    expect(formatBlinkingClock(5_400_000)).toBe('1:30')
    expect(formatBlinkingClock(10 * H + 5 * 60_000)).toBe('10:05')
  })

  it('blinks the colon: ":" for the first half-second, " " after', () => {
    expect(formatBlinkingClock(H + 200)).toBe('1:00')
    expect(formatBlinkingClock(H + 500)).toBe('1:00')
    expect(formatBlinkingClock(H + 800)).toBe('1 00')
  })
})

describe('formatClock', () => {
  it('shows MM:SS under an hour', () => {
    expect(formatClock(0)).toBe('00:00')
    expect(formatClock(5_000)).toBe('00:05')
    expect(formatClock(65_000)).toBe('01:05')
  })

  it('shows H:MM:SS at/over an hour', () => {
    expect(formatClock(3_661_000)).toBe('1:01:01')
    expect(formatClock(36_000_000)).toBe('10:00:00')
  })

  it('never goes negative', () => {
    expect(formatClock(-5000)).toBe('00:00')
  })
})

describe('formatHoursMinutes', () => {
  it('formats totals compactly', () => {
    expect(formatHoursMinutes(0)).toBe('0m')
    expect(formatHoursMinutes(45_000)).toBe('45s')
    expect(formatHoursMinutes(120_000)).toBe('2m')
    expect(formatHoursMinutes(3_660_000)).toBe('1h 1m')
  })
})

describe('formatHoursMinutesSeconds', () => {
  it('keeps the seconds a compact total would drop', () => {
    expect(formatHoursMinutesSeconds(0)).toBe('0s')
    expect(formatHoursMinutesSeconds(45_000)).toBe('45s')
    expect(formatHoursMinutesSeconds(125_000)).toBe('2m 5s')
    expect(formatHoursMinutesSeconds(3_661_000)).toBe('1h 1m 1s')
  })

  it('counts hours past a day rather than rolling over', () => {
    expect(formatHoursMinutesSeconds(26 * H + 1_000)).toBe('26h 0m 1s')
  })
})

describe('formatClockHM', () => {
  it('shows hours:padded-minutes', () => {
    expect(formatClockHM(3 * H + 50 * 60_000)).toBe('3:50') // 3h 50m
    expect(formatClockHM(5 * 60_000)).toBe('0:05')
    expect(formatClockHM(2 * H)).toBe('2:00')
  })
})

describe('formatDecimalHours', () => {
  it('formats decimal hours to two places, locale-aware', () => {
    expect(formatDecimalHours(3 * H + 50 * 60_000, 'de')).toBe('3,83') // 3h50m = 3.833h
    expect(formatDecimalHours(3 * H + 50 * 60_000, 'en')).toBe('3.83')
    expect(formatDecimalHours(2 * H, 'en')).toBe('2.00')
  })
  it('never goes negative', () => {
    expect(formatDecimalHours(-1000, 'en')).toBe('0.00')
  })
})

describe('calcElapsedMs', () => {
  it('is now - start, clamped at 0', () => {
    expect(calcElapsedMs(1000, 4000)).toBe(3000)
    expect(calcElapsedMs(5000, 4000)).toBe(0)
  })
})

describe('parseDurationInput', () => {
  it('reads the unit form the app prints', () => {
    expect(parseDurationInput('1h 0m 30s')).toBe(3_630_000)
    expect(parseDurationInput('1h30m')).toBe(5_400_000)
    expect(parseDurationInput('90m')).toBe(5_400_000)
    expect(parseDurationInput('45s')).toBe(45_000)
    expect(parseDurationInput(' 2H ')).toBe(7_200_000)
  })

  it('reads decimals with either separator', () => {
    expect(parseDurationInput('1.5h')).toBe(5_400_000)
    expect(parseDurationInput('1,5h')).toBe(5_400_000)
  })

  it('reads the clock form', () => {
    expect(parseDurationInput('1:30')).toBe(5_400_000)
    expect(parseDurationInput('1:30:15')).toBe(5_415_000)
    expect(parseDurationInput('0:05')).toBe(300_000)
  })

  it('reads a bare number as hours', () => {
    expect(parseDurationInput('2')).toBe(7_200_000)
    expect(parseDurationInput('1.5')).toBe(5_400_000)
    expect(parseDurationInput('0')).toBe(0)
  })

  it('returns null for anything that is not a duration', () => {
    expect(parseDurationInput('')).toBeNull()
    expect(parseDurationInput('   ')).toBeNull()
    expect(parseDurationInput('soon')).toBeNull()
    expect(parseDurationInput('1h x')).toBeNull()
    expect(parseDurationInput('-1h')).toBeNull()
    expect(parseDurationInput('1:75')).toBeNull()
  })
})

describe('formatDuration', () => {
  const MIN = 60_000

  it('hm: totals drop seconds, exact keeps them', () => {
    expect(formatDuration(H + 5 * MIN + 30_000, { style: 'hm' })).toBe('1h 5m')
    expect(formatDuration(H + 5 * MIN + 30_000, { style: 'hm', seconds: true })).toBe('1h 5m 30s')
    expect(formatDuration(45_000, { style: 'hm' })).toBe('45s')
    expect(formatDuration(0, { style: 'hm' })).toBe('0m')
    expect(formatDuration(0, { style: 'hm', seconds: true })).toBe('0s')
  })

  it('hm: drops the minutes of a whole hour when asked, and only then', () => {
    expect(formatDuration(80 * H, { style: 'hm', dropZeroMinutes: true })).toBe('80h')
    expect(formatDuration(80 * H + 5 * MIN, { style: 'hm', dropZeroMinutes: true })).toBe('80h 5m')
    expect(formatDuration(0, { style: 'hm', dropZeroMinutes: true })).toBe('0m')
    expect(formatDuration(80 * H, { style: 'hm' })).toBe('80h 0m')
    // the other styles have no unit to drop
    expect(formatDuration(80 * H, { style: 'clock', dropZeroMinutes: true })).toBe('80:00')
  })

  it('clock: H:MM for totals, H:MM:SS when seconds are asked for', () => {
    expect(formatDuration(H + 5 * MIN + 30_000, { style: 'clock' })).toBe('1:05')
    expect(formatDuration(H + 5 * MIN + 30_000, { style: 'clock', seconds: true })).toBe('1:05:30')
    expect(formatDuration(5 * MIN, { style: 'clock' })).toBe('0:05')
    expect(formatDuration(0, { style: 'clock', seconds: true })).toBe('0:00:00')
    expect(formatDuration(25 * H, { style: 'clock' })).toBe('25:00')
  })

  it('decimal: two places in the given locale, seconds fold into the fraction', () => {
    expect(formatDuration(90 * MIN, { style: 'decimal', locale: 'en-US' })).toBe('1.50')
    expect(formatDuration(90 * MIN, { style: 'decimal', locale: 'de-DE' })).toBe('1,50')
    expect(
      formatDuration(H + 5 * MIN + 30_000, {
        style: 'decimal',
        locale: 'en-US',
        seconds: true,
      }),
    ).toBe('1.09')
    expect(formatDuration(1234 * H + 33 * MIN, { style: 'decimal', locale: 'de-CH' })).toMatch(
      /^1.234[.,]55$/,
    )
  })

  it('clamps negatives to zero in every style', () => {
    expect(formatDuration(-5000, { style: 'hm' })).toBe('0m')
    expect(formatDuration(-5000, { style: 'clock' })).toBe('0:00')
    expect(formatDuration(-5000, { style: 'decimal', locale: 'en-US' })).toBe('0.00')
  })
})
