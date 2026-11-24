import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import Tasks from './tasks.vue'
import { setSwitch } from '@/components/ui/switchTesting'

describe('Settings › Tasks', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('toggles coarse grouping of the Done section', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    expect(settings.coarseDoneGrouping).toBe(true) // on by default
    const wrapper = mount(Tasks, { global: { plugins: [pinia] } })
    await setSwitch(wrapper.get('[data-test="coarse-done-grouping"]'), false)
    expect(settings.coarseDoneGrouping).toBe(false)
  })
})
