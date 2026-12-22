import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'

let desktop = true
vi.mock('@/storage', () => ({ isTauri: () => desktop }))
const telemetry = vi.hoisted(() => ({ offered: true }))
vi.mock('@/telemetry/telemetry', () => ({ telemetry }))

const autostart = vi.hoisted(() => ({
  isEnabled: vi.fn(async () => false),
  enable: vi.fn(async () => {}),
  disable: vi.fn(async () => {}),
}))
vi.mock('@tauri-apps/plugin-autostart', () => autostart)

import { flushPromises } from '@vue/test-utils'
import General from './general.vue'
import { isOn, setSwitch } from '@/components/ui/switchTesting'

describe('settings: general', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    desktop = true
    telemetry.offered = true
    autostart.isEnabled.mockReset().mockResolvedValue(false)
    autostart.enable.mockReset().mockResolvedValue(undefined)
    autostart.disable.mockReset().mockResolvedValue(undefined)
  })

  it('starting with Windows shows what Windows holds and changes it there', async () => {
    autostart.isEnabled.mockResolvedValue(true)
    const wrapper = mount(General)
    await flushPromises()
    const box = wrapper.get('[data-test="autostart"]')
    expect(isOn(box)).toBe(true)
    await setSwitch(box, false)
    await flushPromises()
    expect(autostart.disable).toHaveBeenCalledOnce()
    await setSwitch(box, true)
    await flushPromises()
    expect(autostart.enable).toHaveBeenCalledOnce()
  })

  it('a refused change puts the box back and says so', async () => {
    autostart.enable.mockRejectedValue(new Error('denied'))
    const wrapper = mount(General)
    await flushPromises()
    const box = wrapper.get('[data-test="autostart"]')
    await setSwitch(box, true)
    await flushPromises()
    expect(isOn(box)).toBe(false)
    expect(wrapper.find('[data-test="autostart-failed"]').exists()).toBe(true)
  })

  it('shows no start-with-Windows setting in the web app', () => {
    desktop = false
    const wrapper = mount(General)
    expect(wrapper.find('[data-test="autostart"]').exists()).toBe(false)
  })

  it('keeps running in the tray when closed, until switched off', async () => {
    const wrapper = mount(General)
    const box = wrapper.get('[data-test="close-to-tray"]')
    expect(isOn(box)).toBe(true)
    await setSwitch(box, false)
    expect(useSettingsStore().closeToTray).toBe(false)
  })

  it('shows no close-to-tray setting in the web app', () => {
    desktop = false
    expect(mount(General).find('[data-test="close-to-tray"]').exists()).toBe(false)
  })

  it('switches automatic update downloads on and off', async () => {
    const wrapper = mount(General)
    const box = wrapper.get('[data-test="update-auto-download"]')
    expect(isOn(box)).toBe(false)
    await setSwitch(box, true)
    expect(useSettingsStore().autoDownloadUpdates).toBe(true)
    await setSwitch(box, false)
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
    const usage = wrapper.get('[data-test="share-usage"]')
    const errors = wrapper.get('[data-test="send-errors"]')
    expect(isOn(usage)).toBe(false)
    expect(isOn(errors)).toBe(false)
    await setSwitch(usage, true)
    expect(useSettingsStore().shareUsageStats).toBe(true)
    expect(useSettingsStore().sendErrorReports).toBe(false)
    await setSwitch(errors, true)
    expect(useSettingsStore().sendErrorReports).toBe(true)
  })

  it('offers neither where the build has nowhere to send them', () => {
    telemetry.offered = false
    const wrapper = mount(General)
    expect(wrapper.find('[data-test="share-usage"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="send-errors"]').exists()).toBe(false)
  })
})
