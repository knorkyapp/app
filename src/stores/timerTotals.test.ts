import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from './timer'
import { useTasksStore } from './tasks'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return 'device-xyz'
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

// The day total in the title bar is "finished entries" plus "the live share of
// what runs". These tests pin that the sum never jumps backwards when a timer
// stops or when the running set is read again.
const T0 = new Date(2026, 9, 8, 10, 0, 0).getTime()

async function seedTask(): Promise<string> {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
  return (await repo.createTask({ projectId: p.id, title: 'Build' })).id
}

/** What the title bar shows: finished time today plus every live share. */
function dayTotalMs(now: number): number {
  const tasks = useTasksStore()
  const timer = useTimerStore()
  let ms = 0
  for (const secs of tasks.todayTotals.values()) ms += secs * 1000
  return ms + timer.totalLiveCreditedMs(now)
}

describe('the day total across a stop', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(T0)
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('counts the stopped session at once, without waiting for a reload', async () => {
    const taskId = await seedTask()
    const tasks = useTasksStore()
    const timer = useTimerStore()
    await tasks.loadTotals()
    await timer.start(taskId, '')

    vi.setSystemTime(T0 + 60_000)
    expect(dayTotalMs(T0 + 60_000)).toBe(60_000)
    await timer.stop(timer.runningEntries[0].id)

    // before: 0 here — the time it showed when the timer was started
    expect(dayTotalMs(T0 + 60_000)).toBe(60_000)
    expect(tasks.totals.get(taskId)).toBe(60)
  })

  it('does not count the session twice once the totals are read again', async () => {
    const taskId = await seedTask()
    const tasks = useTasksStore()
    const timer = useTimerStore()
    await timer.start(taskId, '')
    vi.setSystemTime(T0 + 60_000)
    await timer.stop(timer.runningEntries[0].id)
    await tasks.loadTotals()

    expect(tasks.todayTotals.get(taskId)).toBe(60)
    expect(tasks.totals.get(taskId)).toBe(60)
  })

  it('counts each stopped timer when all stop at once', async () => {
    const taskId = await seedTask()
    const tasks = useTasksStore()
    const timer = useTimerStore()
    await timer.start(taskId, '')
    vi.setSystemTime(T0 + 30_000)
    await timer.stopAll()

    expect(tasks.todayTotals.get(taskId)).toBe(30)
  })

  it('shows no live share for an entry the totals already count as finished', async () => {
    const taskId = await seedTask()
    const tasks = useTasksStore()
    const timer = useTimerStore()
    await timer.start(taskId, '')
    const id = timer.runningEntries[0].id
    vi.setSystemTime(T0 + 60_000)
    // another path finished it in storage, and a reload read that, before
    // this device took it off its running list
    await (await getRepository()).stopTimer(id, 60_000, 'device-xyz')
    await tasks.loadTotals()

    expect(timer.runningEntries.map((e) => e.id)).toContain(id)
    expect(dayTotalMs(T0 + 60_000)).toBe(60_000)
  })
})

describe('reading the running set again', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(T0)
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })
  afterEach(() => vi.useRealTimers())

  it("keeps this device's running clock where it was, not at the last saved beat", async () => {
    const taskId = await seedTask()
    const timer = useTimerStore()
    await timer.start(taskId, '')
    const id = timer.runningEntries[0].id

    // ten seconds on, nothing banked yet; then a page opens and reads again
    vi.setSystemTime(T0 + 10_000)
    await timer.init()

    // before: 0 — the clock fell back to the last saved beat
    expect(timer.liveCreditedFor(id, T0 + 10_000)).toBe(10_000)
  })
})
