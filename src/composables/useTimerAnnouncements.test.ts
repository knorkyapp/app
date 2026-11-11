import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent } from 'vue'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { i18n } from '@/i18n'
import { useTimerStore } from '@/stores/timer'
import { useBreaksStore } from '@/stores/breaks'
import { useTasksStore } from '@/stores/tasks'
import { SETTLE_MS, useTimerAnnouncements } from './useTimerAnnouncements'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return 'device-here'
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))
const announce = vi.hoisted(() => vi.fn())
vi.mock('@/a11y/announcer', () => ({ announce }))

type Repo = Awaited<ReturnType<typeof getRepository>>

describe('useTimerAnnouncements', () => {
  enableAutoUnmount(afterEach)
  let pinia: Pinia
  let repo: Repo
  let alpha: string
  let beta: string
  let gamma: string

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    i18n.global.locale.value = 'en'
    announce.mockClear()
    repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
    alpha = (await repo.createTask({ projectId: p.id, title: 'Alpha' })).id
    beta = (await repo.createTask({ projectId: p.id, title: 'Beta' })).id
    gamma = (await repo.createTask({ projectId: p.id, title: 'Gamma' })).id
    await useTasksStore().loadAll()
  })
  afterEach(() => vi.useRealTimers())

  function listen() {
    mount(
      defineComponent({
        setup() {
          useTimerAnnouncements()
          return () => null
        },
      }),
      { global: { plugins: [pinia, i18n] } },
    )
  }

  /** What App.vue does at launch: the timers, then the break. */
  async function launch() {
    listen()
    await useTimerStore().init()
    await useBreaksStore().load()
  }

  /** Let the running set settle, and return what was announced meanwhile. */
  async function heard(): Promise<string[]> {
    await vi.advanceTimersByTimeAsync(SETTLE_MS)
    const said = announce.mock.calls.map((c) => c[0] as string)
    announce.mockClear()
    return said
  }

  it('nothing is announced on first load', async () => {
    await repo.startTimer(alpha, '', 'device-here')
    await repo.startTimer(beta, '', 'other-device')
    await launch()
    expect(useTimerStore().runningEntries).toHaveLength(2)
    expect(await heard()).toEqual([])
  })

  it('nothing is announced on first load with a break running', async () => {
    await repo.startBreak('device-here', '')
    await launch()
    expect(useBreaksStore().running).not.toBeNull()
    expect(await heard()).toEqual([])
  })

  it('starting, switching, adding and stopping are announced', async () => {
    await launch()
    const timer = useTimerStore()

    await timer.start(alpha, '')
    expect(await heard()).toEqual(['Timer started: Alpha'])

    // a switch stops Alpha before Beta starts: one message, not "stopped" first
    await timer.start(beta, '')
    expect(await heard()).toEqual(['Switched to Beta'])

    await timer.startAlongside(gamma, '')
    expect(await heard()).toEqual(['Also tracking Gamma'])

    // one of two stopped: a timer stopped, though another still runs
    const g = timer.runningEntries.find((e) => e.taskId === gamma)!
    await timer.stop(g.id)
    expect(await heard()).toEqual(['Timer stopped'])

    await timer.stopAll()
    expect(await heard()).toEqual(['Timer stopped'])
  })

  it('a break start and end are announced', async () => {
    await launch()
    const timer = useTimerStore()
    const breaks = useBreaksStore()
    await timer.start(alpha, '')
    await heard()

    // the break stops the timer: only the break is said
    await breaks.start()
    expect(timer.runningEntries).toHaveLength(0)
    expect(await heard()).toEqual(['Break started'])

    await breaks.end()
    expect(await heard()).toEqual(['Break ended'])

    // ending it with the work brought back says both, in one message
    await timer.start(alpha, '')
    await heard()
    await breaks.start()
    await heard()
    await breaks.end({ resume: true })
    expect(await heard()).toEqual(['Break ended. Timer started: Alpha'])
  })

  it('a change from another device is announced', async () => {
    await launch()
    const timer = useTimerStore()
    const breaks = useBreaksStore()

    const a = await repo.startTimer(alpha, '', 'other-device')
    await timer.discover()
    expect(await heard()).toEqual(['Timer started: Alpha'])

    await repo.startTimer(beta, '', 'other-device')
    await repo.startTimer(gamma, '', 'other-device')
    await timer.discover()
    expect(await heard()).toEqual(['Also tracking Beta and Gamma'])

    await repo.stopTimer(a.id, 0)
    await timer.discover()
    expect(await heard()).toEqual(['Timer stopped'])

    await repo.startBreak('other-device', '')
    await breaks.load()
    expect(await heard()).toEqual(['Break started'])
  })

  it('names a task this device does not know yet without a blank', async () => {
    await launch()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'Other', color: '#0000ff' })
    const unseen = await repo.createTask({ projectId: p.id, title: 'Unseen' })
    await repo.startTimer(unseen.id, '', 'other-device')
    await useTimerStore().discover()
    expect(await heard()).toEqual(['Timer started: (unnamed task)'])
  })

  it('says it in German', async () => {
    i18n.global.locale.value = 'de'
    await launch()
    await useTimerStore().start(alpha, '')
    expect(await heard()).toEqual(['Timer gestartet: Alpha'])
    await useBreaksStore().start()
    expect(await heard()).toEqual(['Pause gestartet'])
  })
})
