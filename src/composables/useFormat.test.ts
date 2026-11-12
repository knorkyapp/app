// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from './useFormat'

const H = 3_600_000
const at = new Date(2026, 8, 21, 13, 5).toISOString()

describe('useFormat', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it("reproduces today's output on the defaults", () => {
    const fmt = useFormat()
    expect(fmt.duration(H + 30 * 60_000)).toBe('1h 30m')
    expect(fmt.duration(H + 30 * 60_000 + 5000, { seconds: true })).toBe('1h 30m 5s')
    expect(fmt.weekStart.value).toBe('monday')
    expect(fmt.hourCycle.value).toBeUndefined()
  })

  it('follows the store when a setting changes', () => {
    const settings = useSettingsStore()
    const fmt = useFormat()

    settings.durationFormat = 'clock'
    expect(fmt.duration(H + 30 * 60_000)).toBe('1:30')

    settings.durationFormat = 'decimal'
    settings.numberFormat = 'de-DE'
    expect(fmt.duration(H + 30 * 60_000)).toBe('1,50')
    expect(fmt.money(123456, 'EUR')).toBe('1.234,56 €')

    settings.timeFormat = '12h'
    expect(fmt.hourCycle.value).toBe('h12')
    expect(fmt.time(at)).toMatch(/^1:05\sPM$/)

    settings.timeFormat = '24h'
    settings.locale = 'en'
    expect(fmt.time(at)).toBe('13:05')

    settings.weekStart = 'sunday'
    expect(fmt.weekStart.value).toBe('sunday')
  })

  it('resolves whether the clock reads 12-hour from the hour cycle and locale', () => {
    const settings = useSettingsStore()
    const fmt = useFormat()

    settings.timeFormat = 'auto'
    settings.locale = 'en'
    expect(fmt.twelveHour.value).toBe(true)

    settings.locale = 'de'
    expect(fmt.twelveHour.value).toBe(false)

    settings.timeFormat = '24h'
    settings.locale = 'en'
    expect(fmt.twelveHour.value).toBe(false)
  })
})
