import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { i18n } from '@/i18n'
import type { TimeEntry } from '@/domain/types'
import { useSettingsStore } from '@/stores/settings'
import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'
import type { Task } from '@/domain/types'
import { useLongTimerNotice } from './useLongTimerNotice'

const plugin = vi.hoisted(() => ({
  isPermissionGranted: vi.fn(async () => true),
  requestPermission: vi.fn(async () => 'granted'),
  sendNotification: vi.fn(),
}))
vi.mock('@tauri-apps/plugin-notification', () => plugin)
// The desktop's settings file: these tests look at the messages, not at saving.
vi.mock('@/utils/settingsPersistence', () => ({
  settingsPersistence: { get: vi.fn(async () => null), set: vi.fn(async () => {}) },
}))

const NOW = Date.parse('2026-11-04T18:00:00.000Z')
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString()

function entry(id: string, startTime: string): TimeEntry {
  return { id, taskId: `task-${id}`, startTime } as TimeEntry
}

describe('useLongTimerNotice', () => {
  let pinia: Pinia
  let wrapper: VueWrapper | undefined

  function start(desktop = true) {
    if (desktop) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    wrapper = mount(
      defineComponent({
        setup() {
          useLongTimerNotice()
          return () => null
        },
      }),
      { global: { plugins: [pinia, i18n] } },
    )
  }

  async function settled() {
    await nextTick()
    await flushPromises()
    await vi.dynamicImportSettled()
    await flushPromises()
  }

  async function loadedSettings() {
    const settings = useSettingsStore()
    await settings.load()
    return settings
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] })
    localStorage.clear()
    plugin.sendNotification.mockClear()
    plugin.isPermissionGranted.mockResolvedValue(true)
    plugin.requestPermission.mockResolvedValue('granted')
    pinia = createPinia()
    setActivePinia(pinia)
    i18n.global.locale.value = 'en'
    const tasks = useTasksStore()
    vi.spyOn(tasks, 'loadAll').mockImplementation(async () => {
      tasks.lookup = new Map([['task-a', { id: 'task-a', title: 'Write the offer' } as Task]])
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
    vi.useRealTimers()
  })

  it('tells about a timer past 9 hours by default, and only once', async () => {
    await loadedSettings()
    useTimerStore().runningEntries = [entry('a', hoursAgo(10))]
    start()
    await settled()
    expect(plugin.sendNotification).toHaveBeenCalledTimes(1)
    expect(plugin.sendNotification.mock.calls[0][0].body).toContain('more than 9 hours')

    vi.advanceTimersByTime(180_000)
    await settled()
    expect(plugin.sendNotification).toHaveBeenCalledTimes(1)
  })

  it('names the task, also when the task list is not read yet', async () => {
    await loadedSettings()
    expect(useTasksStore().lookup.size).toBe(0)
    useTimerStore().runningEntries = [entry('a', hoursAgo(10))]
    start()
    await settled()
    expect(plugin.sendNotification.mock.calls[0][0].body).toContain('Write the offer')
  })

  it('tells when a running timer reaches the limit', async () => {
    await loadedSettings()
    useTimerStore().runningEntries = [entry('a', hoursAgo(8.99))]
    start()
    await settled()
    expect(plugin.sendNotification).not.toHaveBeenCalled()

    vi.advanceTimersByTime(60_000)
    await settled()
    expect(plugin.sendNotification).toHaveBeenCalledTimes(1)
  })

  it('does not repeat the message after a restart', async () => {
    await loadedSettings()
    useTimerStore().runningEntries = [entry('a', hoursAgo(10))]
    start()
    await settled()
    wrapper?.unmount()
    start()
    await settled()
    expect(plugin.sendNotification).toHaveBeenCalledTimes(1)
  })

  it('stays quiet when switched off', async () => {
    const settings = await loadedSettings()
    settings.longTimerNoticeEnabled = false
    useTimerStore().runningEntries = [entry('a', hoursAgo(10))]
    start()
    await settled()
    expect(plugin.sendNotification).not.toHaveBeenCalled()
  })

  it('uses the hours from the setting, also when they change', async () => {
    const settings = await loadedSettings()
    settings.longTimerNoticeHours = 12
    useTimerStore().runningEntries = [entry('a', hoursAgo(10))]
    start()
    await settled()
    expect(plugin.sendNotification).not.toHaveBeenCalled()

    settings.longTimerNoticeHours = 1
    await settled()
    expect(plugin.sendNotification).toHaveBeenCalledTimes(1)
    expect(plugin.sendNotification.mock.calls[0][0].body).toContain('more than 1 hour.')
  })

  it('waits while the hours field holds no valid number', async () => {
    const settings = await loadedSettings()
    useTimerStore().runningEntries = [entry('a', hoursAgo(10))]
    settings.longTimerNoticeHours = '' as unknown as number
    start()
    await settled()
    expect(plugin.sendNotification).not.toHaveBeenCalled()
  })

  it('waits for the stored settings, or a switch set to off would be ignored', async () => {
    useTimerStore().runningEntries = [entry('a', hoursAgo(10))]
    start()
    await settled()
    expect(plugin.sendNotification).not.toHaveBeenCalled()
  })

  it('puts timers that reach the limit together into one message', async () => {
    await loadedSettings()
    useTimerStore().runningEntries = [entry('a', hoursAgo(10)), entry('b', hoursAgo(11))]
    start()
    await settled()
    expect(plugin.sendNotification).toHaveBeenCalledTimes(1)
    expect(plugin.sendNotification.mock.calls[0][0].body).toContain('+1')
  })

  it('speaks the language of the app', async () => {
    await loadedSettings()
    i18n.global.locale.value = 'de'
    useTimerStore().runningEntries = [entry('a', hoursAgo(10))]
    start()
    await settled()
    expect(plugin.sendNotification.mock.calls[0][0].body).toContain('9 Stunden')
  })

  it('sends nothing when Windows refuses', async () => {
    plugin.isPermissionGranted.mockResolvedValue(false)
    plugin.requestPermission.mockResolvedValue('denied')
    await loadedSettings()
    useTimerStore().runningEntries = [entry('a', hoursAgo(10))]
    start()
    await settled()
    expect(plugin.sendNotification).not.toHaveBeenCalled()
  })

  it('does nothing in a browser', async () => {
    await loadedSettings()
    useTimerStore().runningEntries = [entry('a', hoursAgo(10))]
    start(false)
    await settled()
    expect(plugin.sendNotification).not.toHaveBeenCalled()
  })
})
