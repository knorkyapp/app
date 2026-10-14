import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { setClockOffset } from '@/utils/clock'
import { useTimerStore } from './timer'

// The timer reads the app's clock (src/utils/clock.ts), not the device's: on a
// device whose clock is off, what it stores is the corrected time.

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return 'this-device'
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

const T = Date.parse('2026-01-01T10:00:00Z')
const MIN = 60_000

async function seedTask(): Promise<string> {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
  return (await repo.createTask({ projectId: p.id, title: 'Build' })).id
}

describe('the timer on a device whose clock is off', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })

  afterEach(() => {
    setClockOffset(0)
    vi.useRealTimers()
  })

  it('stamps the start and stop with the corrected time, and counts the real duration', async () => {
    const taskId = await seedTask()
    // This device's clock is 10 minutes behind.
    vi.useFakeTimers({ now: T - 10 * MIN })
    setClockOffset(10 * MIN)
    const timer = useTimerStore()
    await timer.init()

    const entry = await timer.start(taskId, '')
    expect(Date.parse(entry.startTime)).toBe(T)

    vi.setSystemTime(T - 10 * MIN + 30_000)
    await timer.stop(entry.id)

    const [stopped] = await (await getRepository()).listEntriesByTask(taskId)
    expect(Date.parse(stopped.endTime ?? '')).toBe(T + 30_000)
    expect(stopped.durationMs).toBe(30_000)
  })

  it('does not count a clock correction made while it runs as worked time', async () => {
    const taskId = await seedTask()
    vi.useFakeTimers({ now: T })
    const timer = useTimerStore()
    await timer.init()
    const entry = await timer.start(taskId, '')

    vi.setSystemTime(T + 30_000)
    setClockOffset(10 * MIN) // measured late: this clock was 10 minutes behind
    expect(timer.liveCreditedFor(entry.id, Date.now() + 10 * MIN)).toBe(30_000)
    vi.setSystemTime(T + 60_000)
    await timer.stop(entry.id)

    const [stopped] = await (await getRepository()).listEntriesByTask(taskId)
    expect(stopped.durationMs).toBe(60_000)
  })

  it('does not take over a timer whose owner is still beating, when this clock runs ahead', async () => {
    const taskId = await seedTask()
    const repo = await getRepository()
    // Another device started a timer at T, and beat then.
    vi.useFakeTimers({ now: T })
    await repo.startTimer(taskId, '', 'other-device')
    // This device's clock runs 3 minutes ahead; the owner fell silent 10 s ago
    // by the corrected clock, but over 2 minutes ago by this device's own.
    vi.setSystemTime(T + 3 * MIN + 10_000)
    setClockOffset(-3 * MIN)
    const claim = vi.spyOn(repo, 'claimRunningEntry')

    const timer = useTimerStore()
    await timer.init()
    await timer.discover()

    expect(claim).not.toHaveBeenCalled()
    expect(timer.runningEntries.map((e) => e.ownerDeviceId)).toEqual(['other-device'])
  })
})
