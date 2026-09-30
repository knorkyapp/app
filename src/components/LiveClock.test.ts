import { describe, expect, it, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import LiveClock from './LiveClock.vue'
import { useSettingsStore } from '@/stores/settings'
import { DEFAULT_CLOCK_STYLE } from '@/styles/clock'

const MS = 2 * 3_600_000 + 7 * 60_000

/** The segment style draws polygons; the plain one is text only. */
function render() {
  const w = mount(LiveClock, { props: { ms: MS } })
  return { drawn: w.findAll('polygon').length > 0, text: w.text() }
}

describe('LiveClock', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('draws the seven-segment style by default', () => {
    expect(DEFAULT_CLOCK_STYLE).toBe('segment')
    expect(render().drawn).toBe(true)
  })

  it('follows the clock-style setting', () => {
    useSettingsStore().clockStyle = 'plain'
    expect(render().drawn).toBe(false)
  })

  it('shows the same reading whichever style is picked', () => {
    const settings = useSettingsStore()
    settings.clockStyle = 'segment'
    const segment = render().text
    settings.clockStyle = 'plain'
    expect(render().text).toBe(segment)
    expect(segment).toMatch(/^2[:\s]07$/)
  })

  it('lets the settings preview override the setting', () => {
    useSettingsStore().clockStyle = 'plain'
    const w = mount(LiveClock, { props: { ms: MS, variant: 'segment' } })
    expect(w.findAll('polygon').length).toBeGreaterThan(0)
  })
})
