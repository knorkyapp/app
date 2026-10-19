import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'

let desktop = true
vi.mock('@/storage', () => ({ isTauri: () => desktop }))

import General from './general.vue'

describe('settings: general', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    desktop = true
  })

  it('switches automatic update downloads on and off', async () => {
    const wrapper = mount(General)
    const box = wrapper.get<HTMLInputElement>('[data-test="update-auto-download"]')
    expect(box.element.checked).toBe(false)
    await box.setValue(true)
    expect(useSettingsStore().autoDownloadUpdates).toBe(true)
    await box.setValue(false)
    expect(useSettingsStore().autoDownloadUpdates).toBe(false)
  })

  it('shows no update settings in the web app', () => {
    desktop = false
    const wrapper = mount(General)
    expect(wrapper.find('[data-test="update-auto-download"]').exists()).toBe(false)
    expect(wrapper.find('[data-setting="app-update"]').exists()).toBe(false)
  })
})
