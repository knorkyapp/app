import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import Tracking from './tracking.vue'

describe('Settings › Tracking', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('edits the idle threshold', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mount(Tracking, { global: { plugins: [pinia] } })
    await wrapper.find('[data-test="idle-threshold"]').setValue(12)
    expect(useSettingsStore().idleThresholdMinutes).toBe(12)
  })
})
