import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useBreaksStore } from '@/stores/breaks'
import { useSettingsStore } from '@/stores/settings'
import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'
import { useToastsStore } from '@/stores/toasts'
import BreakButton from './BreakButton.vue'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return 'device-a'
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-09T09:00:00.000Z'))
  setActivePinia(createPinia())
  __setRepository(createMemoryAdapter())
  localStorage.clear()
})
afterEach(() => vi.useRealTimers())

const withBreaks = () => (useSettingsStore().breaksEnabled = true)

async function runningTask(): Promise<string> {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
  const t = await repo.createTask({ projectId: p.id, title: 'A' })
  await useTasksStore().loadAll()
  await useTimerStore().start(t.id, '')
  return t.id
}

const button = (w: ReturnType<typeof mount>) => w.find('[data-test="break-button"]')

describe('BreakButton', () => {
  it('is not there while breaks are switched off', () => {
    expect(button(mount(BreakButton)).exists()).toBe(false)
  })

  it('offers to start a break while breaks are on', () => {
    withBreaks()
    const b = button(mount(BreakButton))
    expect(b.attributes('aria-label')).toBe('Start break')
    expect(b.attributes('title')).toBeUndefined()
    expect(b.attributes('aria-pressed')).toBe('false')
  })

  it('starts a break, which stops the running timer', async () => {
    withBreaks()
    await runningTask()
    const wrapper = mount(BreakButton)

    await button(wrapper).trigger('click')
    await flushPromises()

    expect(useBreaksStore().running).not.toBeNull()
    expect(useTimerStore().runningEntries).toEqual([])
    expect(button(wrapper).attributes('aria-pressed')).toBe('true')
    // the name starts with the break's time, which the button shows
    expect(button(wrapper).attributes('aria-label')).toBe(
      `${button(wrapper).get('[data-test="break-elapsed"]').text()}, End break and get back to work`,
    )
  })

  it('shows how long the break has run', async () => {
    withBreaks()
    const wrapper = mount(BreakButton)
    await button(wrapper).trigger('click')
    await flushPromises()

    vi.setSystemTime(new Date('2026-10-09T09:12:00.000Z'))
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()

    expect(wrapper.find('[data-test="break-elapsed"]').text()).toBe('12m')
  })

  it('ends the break and starts again what it stopped', async () => {
    withBreaks()
    const taskId = await runningTask()
    const wrapper = mount(BreakButton)
    await button(wrapper).trigger('click')
    await flushPromises()

    await button(wrapper).trigger('click')
    await flushPromises()

    expect(useBreaksStore().running).toBeNull()
    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
    expect(button(wrapper).attributes('aria-pressed')).toBe('false')
  })

  it('stays to end a running break after breaks were switched off', async () => {
    withBreaks()
    const wrapper = mount(BreakButton)
    await button(wrapper).trigger('click')
    await flushPromises()

    useSettingsStore().breaksEnabled = false
    await flushPromises()

    expect(button(wrapper).attributes('aria-pressed')).toBe('true')
  })

  it('tells when the break cannot start', async () => {
    withBreaks()
    vi.spyOn(useBreaksStore(), 'start').mockRejectedValue(new Error('disk full'))
    const wrapper = mount(BreakButton)

    await button(wrapper).trigger('click')
    await flushPromises()

    expect(useToastsStore().items.map((t) => t.message)).toEqual([
      'The break could not be saved: disk full',
    ])
  })

  it('break_button_announces_its_shortcut', () => {
    withBreaks()
    expect(button(mount(BreakButton)).attributes('aria-keyshortcuts')).toBe('Control+Alt+B')
  })
})
