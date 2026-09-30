import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import DateTime from './datetime.vue'

describe('Settings › Date, time & numbers', () => {
  let pinia: ReturnType<typeof createPinia>
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    localStorage.clear()
  })

  const mountPage = () => mount(DateTime, { global: { plugins: [pinia] } })

  it('writes each select into its store field', async () => {
    const w = mountPage()
    await w.find('[data-test="time-format"]').setValue('12h')
    await w.find('[data-test="week-start"]').setValue('sunday')
    await w.find('[data-test="duration-format"]').setValue('decimal')
    await w.find('[data-test="number-format"]').setValue('de-DE')
    const s = useSettingsStore()
    expect(s.timeFormat).toBe('12h')
    expect(s.weekStart).toBe('sunday')
    expect(s.durationFormat).toBe('decimal')
    expect(s.numberFormat).toBe('de-DE')
  })

  it('labels the options with real formatter output', () => {
    useSettingsStore().numberFormat = 'en-US'
    const w = mountPage()
    const durationOptions = w.findAll('[data-test="duration-format"] option').map((o) => o.text())
    expect(durationOptions).toEqual(['1h 30m', '1:30', '1.50'])
    const numberOptions = w.findAll('[data-test="number-format"] option').map((o) => o.text())
    expect(numberOptions[1]).toBe('1,234.56')
    expect(numberOptions[2]).toBe('1.234,56')
    expect(numberOptions[3]).toBe(
      new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2 }).format(1234.56),
    )
    expect(numberOptions[4]).toBe(
      new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2 }).format(1234.56),
    )
    const timeOptions = w.findAll('[data-test="time-format"] option').map((o) => o.text())
    expect(timeOptions[1]).toContain('13:05')
    expect(timeOptions[2]).toMatch(/1:05\sPM/)
  })

  it('formats the decimal duration option in the chosen number format', () => {
    useSettingsStore().numberFormat = 'de-DE'
    const w = mountPage()
    const durationOptions = w.findAll('[data-test="duration-format"] option').map((o) => o.text())
    expect(durationOptions[2]).toBe('1,50')
  })
})
