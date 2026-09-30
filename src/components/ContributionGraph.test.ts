import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ContributionGraph from './ContributionGraph.vue'
import { localDateKey } from '@/utils/contributions'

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
})
