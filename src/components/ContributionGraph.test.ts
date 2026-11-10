import { describe, it, expect, beforeEach } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ContributionGraph from './ContributionGraph.vue'
import { localDateKey } from '@/utils/contributions'
import { useSettingsStore } from '@/stores/settings'

describe('ContributionGraph', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('renders a cell for today shaded by its level', () => {
    const today = localDateKey(new Date())
    const daily = new Map([[today, 8 * 3_600_000]]) // level 4
    const wrapper = mount(ContributionGraph, { props: { daily } })

    const cell = wrapper.find(`[data-test="cell-${today}"]`)
    expect(cell.exists()).toBe(true)
    expect(cell.classes()).toContain('lvl-4')
  })

  it('renders empty (level 0) for days with no tracked time', () => {
    const today = localDateKey(new Date())
    const wrapper = mount(ContributionGraph, { props: { daily: new Map() } })
    expect(wrapper.find(`[data-test="cell-${today}"]`).classes()).toContain('lvl-0')
  })

  it('opens on today, at the right end, when the year is wider than the card', async () => {
    const wrapper = mount(ContributionGraph, { props: { daily: new Map() } })
    const scroller = wrapper.get('[data-test="graph-scroll"]').element
    let left = 0
    Object.defineProperty(scroller, 'scrollWidth', { get: () => 900 })
    Object.defineProperty(scroller, 'scrollLeft', {
      get: () => left,
      set: (v: number) => (left = v),
    })
    await nextTick()
    await nextTick()
    expect(left).toBe(900)
  })

  it('can be scrolled from the keyboard: a named stop of its own', () => {
    const wrapper = mount(ContributionGraph, { props: { daily: new Map() } })
    const scroller = wrapper.get('[data-test="graph-scroll"]')
    expect(scroller.attributes('tabindex')).toBe('0')
    expect(scroller.attributes('role')).toBe('region')
    expect(scroller.attributes('aria-label')).toBe('Activity')
  })

  it("names the months in the app's language", () => {
    useSettingsStore().locale = 'de'
    const de = mount(ContributionGraph, { props: { daily: new Map() } }).text()
    expect(de).toContain('Dez')
    useSettingsStore().locale = 'en'
    const en = mount(ContributionGraph, { props: { daily: new Map() } }).text()
    expect(en).toContain('Dec')
  })
})
