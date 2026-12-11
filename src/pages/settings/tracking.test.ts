import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import Tracking from './tracking.vue'
import { isOn, setSwitch } from '@/components/ui/switchTesting'

describe('Settings › Tracking', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('edits the idle threshold on the desktop', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    try {
      const pinia = createPinia()
      setActivePinia(pinia)
      const wrapper = mount(Tracking, { global: { plugins: [pinia] } })
      await wrapper.find('[data-test="idle-threshold"]').setValue(12)
      expect(useSettingsStore().idleThresholdMinutes).toBe(12)
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
    }
  })

  it('offers the long timer message on the desktop: on, after 9 hours, both changeable', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    try {
      const pinia = createPinia()
      setActivePinia(pinia)
      const wrapper = mount(Tracking, { global: { plugins: [pinia] } })
      const box = wrapper.get('[data-test="long-timer-notice"]')
      const hours = wrapper.get<HTMLInputElement>('[data-test="long-timer-hours"]')
      expect(isOn(box)).toBe(true)
      expect(hours.element.value).toBe('9')

      await hours.setValue(6)
      expect(useSettingsStore().longTimerNoticeHours).toBe(6)

      await setSwitch(box, false)
      expect(useSettingsStore().longTimerNoticeEnabled).toBe(false)
      expect(hours.element.disabled).toBe(true)
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
    }
  })

  it('on the web, offers breaks but not idle detection, which needs the desktop', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mount(Tracking, { global: { plugins: [pinia] } })
    expect(wrapper.find('[data-test="idle-threshold"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="long-timer-notice"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="long-timer-hours"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="breaks-enabled"]').exists()).toBe(true)
  })
  it('switches the break answer on and off, off by default', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mount(Tracking, { global: { plugins: [pinia] } })
    const box = wrapper.get('[data-test="breaks-enabled"]')
    expect(isOn(box)).toBe(false)
    await setSwitch(box, true)
    expect(useSettingsStore().breaksEnabled).toBe(true)
  })
  it('toggles coarse grouping of the Done section, under Tasks', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    expect(settings.coarseDoneGrouping).toBe(true) // on by default
    const wrapper = mount(Tracking, { global: { plugins: [pinia] } })
    await setSwitch(wrapper.get('[data-test="coarse-done-grouping"]'), false)
    expect(settings.coarseDoneGrouping).toBe(false)
  })

  it('toggles showing archived clients, under Clients', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    const before = settings.showArchivedClients
    const wrapper = mount(Tracking, { global: { plugins: [pinia] } })
    await setSwitch(wrapper.get('[data-test="show-archived"]'), !before)
    expect(settings.showArchivedClients).toBe(!before)
  })

  it('groups its switches under Tracking, Tasks and Clients', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mount(Tracking, { global: { plugins: [pinia] } })
    expect(wrapper.findAll('h3.group').map((h) => h.text())).toEqual([
      'Tracking',
      'Tasks',
      'Clients',
    ])
  })
})
