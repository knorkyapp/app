import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'

let desktop = true
vi.mock('@/storage', () => ({ isTauri: () => desktop }))
const telemetry = vi.hoisted(() => ({ offered: true }))
vi.mock('@/telemetry/telemetry', () => ({ telemetry }))

import General from './general.vue'

describe('settings: general', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    desktop = true
    telemetry.offered = true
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

  it('offers usage statistics and error reports, both off at first', async () => {
    desktop = false
    const wrapper = mount(General)
    const usage = wrapper.get<HTMLInputElement>('[data-test="share-usage"]')
    const errors = wrapper.get<HTMLInputElement>('[data-test="send-errors"]')
    expect(usage.element.checked).toBe(false)
    expect(errors.element.checked).toBe(false)
    await usage.setValue(true)
    expect(useSettingsStore().shareUsageStats).toBe(true)
    expect(useSettingsStore().sendErrorReports).toBe(false)
    await errors.setValue(true)
    expect(useSettingsStore().sendErrorReports).toBe(true)
  })

  it('offers neither where the build has nowhere to send them', () => {
    telemetry.offered = false
    const wrapper = mount(General)
    expect(wrapper.find('[data-test="share-usage"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="send-errors"]').exists()).toBe(false)
  })
})
