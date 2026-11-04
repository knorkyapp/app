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
      const box = wrapper.get<HTMLInputElement>('[data-test="long-timer-notice"]')
      const hours = wrapper.get<HTMLInputElement>('[data-test="long-timer-hours"]')
      expect(box.element.checked).toBe(true)
      expect(hours.element.value).toBe('9')

      await hours.setValue(6)
      expect(useSettingsStore().longTimerNoticeHours).toBe(6)

      await box.setValue(false)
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
    const box = wrapper.get<HTMLInputElement>('[data-test="breaks-enabled"]')
    expect(box.element.checked).toBe(false)
    await box.setValue(true)
    expect(useSettingsStore().breaksEnabled).toBe(true)
  })
})
