import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  isTimeFormat,
  isDurationFormat,
  isNumberFormat,
  isWeekStart,
  resolveHourCycle,
  resolveNumberLocale,
  isTwelveHour,
} from './formatLocale'

afterEach(() => vi.unstubAllGlobals())

describe('type guards', () => {
  it('accept only the allowed literals', () => {
    expect(isTimeFormat('12h')).toBe(true)
    expect(isTimeFormat('13h')).toBe(false)
    expect(isDurationFormat('decimal')).toBe(true)
    expect(isDurationFormat('hours')).toBe(false)
    expect(isNumberFormat('de-CH')).toBe(true)
    expect(isNumberFormat('xx-XX')).toBe(false)
    expect(isWeekStart('sunday')).toBe(true)
    expect(isWeekStart('saturday')).toBe(false)
    expect(isWeekStart(null)).toBe(false)
  })
})

describe('resolveHourCycle', () => {
  it('maps the explicit choices and leaves auto to the locale', () => {
    expect(resolveHourCycle('24h')).toBe('h23')
    expect(resolveHourCycle('12h')).toBe('h12')
    expect(resolveHourCycle('auto')).toBeUndefined()
  })
})

describe('resolveNumberLocale', () => {
  it('returns an explicit tag as-is', () => {
    expect(resolveNumberLocale('de-DE')).toBe('de-DE')
  })

  it('follows the system language for auto', () => {
    vi.stubGlobal('navigator', { language: 'de-AT' })
    expect(resolveNumberLocale('auto')).toBe('de-AT')
  })

  it('falls back to en-US when there is no navigator', () => {
    vi.stubGlobal('navigator', undefined)
    expect(resolveNumberLocale('auto')).toBe('en-US')
  })
})

describe('isTwelveHour', () => {
  it('trusts an explicit hour cycle over the locale', () => {
    expect(isTwelveHour('h12', 'de')).toBe(true)
    expect(isTwelveHour('h23', 'en')).toBe(false)
  })

  it('falls back to the locale default when the hour cycle is unset', () => {
    expect(isTwelveHour(undefined, 'en')).toBe(true)
    expect(isTwelveHour(undefined, 'de')).toBe(false)
  })
})
