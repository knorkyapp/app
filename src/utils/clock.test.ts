import { describe, it, expect, afterEach, vi } from 'vitest'
import { settingKey } from '@/config/app'
import { clockNow, clockNowIso, clockOffsetMs, setClockOffset } from './clock'

const KEY = settingKey('clockOffsetMs')

describe('the app clock', () => {
  afterEach(() => {
    setClockOffset(0)
    vi.useRealTimers()
    localStorage.clear()
  })

  it('is the device clock while no offset is known', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    expect(clockNow()).toBe(1_000_000)
  })

  it('adds the offset to the device clock', () => {
    vi.useFakeTimers({ now: Date.parse('2026-01-01T10:00:00Z') })
    setClockOffset(-90_000)
    expect(clockNow()).toBe(Date.parse('2026-01-01T09:58:30Z'))
    expect(clockNowIso()).toBe('2026-01-01T09:58:30.000Z')
    expect(clockOffsetMs()).toBe(-90_000)
  })

  it('treats an offset that is not a number as none', () => {
    setClockOffset(5_000)
    setClockOffset(Number.NaN)
    expect(clockOffsetMs()).toBe(0)
  })

  it('remembers the offset for the next launch, and forgets a zero one', () => {
    setClockOffset(5_000)
    expect(localStorage.getItem(KEY)).toBe('5000')
    setClockOffset(0)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('starts from the remembered offset', async () => {
    localStorage.setItem(KEY, '-7000')
    vi.resetModules()
    const fresh = await import('./clock')
    expect(fresh.clockOffsetMs()).toBe(-7000)
  })

  it('starts from zero when the remembered offset is garbage', async () => {
    localStorage.setItem(KEY, 'soon')
    vi.resetModules()
    const fresh = await import('./clock')
    expect(fresh.clockOffsetMs()).toBe(0)
  })
})
