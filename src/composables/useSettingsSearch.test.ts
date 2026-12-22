import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsSearch, resetSettingsSearch } from './useSettingsSearch'

type Api = ReturnType<typeof useSettingsSearch>

// i18n is installed for every mount by vitest.setup.ts — passing it again here
// would warn "Plugin has already been applied to target app".
function mountHarness() {
  let api!: Api
  const Harness = defineComponent({
    setup() {
      api = useSettingsSearch()
      return () => h('div')
    },
  })
  const wrapper = mount(Harness)
  return { api, wrapper }
}

describe('useSettingsSearch', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetSettingsSearch()
  })

  it('starts empty and inactive', () => {
    const { api } = mountHarness()
    expect(api.query.value).toBe('')
    expect(api.active.value).toBe(false)
    expect(api.results.value.entries.size).toBe(0)
  })

  it('becomes active and reports results when the query is set', () => {
    const { api } = mountHarness()
    api.query.value = 'accent'
    expect(api.active.value).toBe(true)
    expect([...api.results.value.sections]).toContain('appearance')
  })

  it('treats a whitespace-only query as inactive', () => {
    const { api } = mountHarness()
    api.query.value = '   '
    expect(api.active.value).toBe(false)
  })

  it('shares one query across consumers', () => {
    const a = mountHarness()
    const b = mountHarness()
    a.api.query.value = 'font'
    expect(b.api.query.value).toBe('font')
  })

  it('resets', () => {
    const { api } = mountHarness()
    api.query.value = 'font'
    resetSettingsSearch()
    expect(api.query.value).toBe('')
  })
})
