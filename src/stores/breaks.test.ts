import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useBreaksStore } from './breaks'
import { useTimerStore } from './timer'
import { useTasksStore } from './tasks'

// This device's id, as the mocked Tauri command answers it.
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return 'device-a'
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

const MIN = 60_000
const DAY = ['2026-10-09T00:00:00.000Z', '2026-10-10T00:00:00.000Z'] as const

async function seedTwoTasks(): Promise<[string, string]> {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
  const a = await repo.createTask({ projectId: p.id, title: 'A' })
  const b = await repo.createTask({ projectId: p.id, title: 'B' })
  return [a.id, b.id]
}

describe('breaks store', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-09T09:00:00.000Z'))
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('a break stops this device’s work and keeps the tasks to resume', async () => {
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.startAlongside(b, '')
    const breaks = useBreaksStore()

    await breaks.start()

    expect(timer.runningEntries).toHaveLength(0)
    expect(timer.lastRunningTaskIds).toEqual([a, b])
    expect(breaks.running?.ownerDeviceId).toBe('device-a')
  })

  it('works with no timer running, and a second start returns the same break', async () => {
    const breaks = useBreaksStore()
    const first = await breaks.start()
    const second = await breaks.start()
    expect(second.id).toBe(first.id)
    expect(await (await getRepository()).listBreaks(...DAY)).toHaveLength(1)
  })

  it('a start finds a break another device started', async () => {
    const other = await (await getRepository()).startBreak('device-b', '')
    expect((await useBreaksStore().start()).id).toBe(other.id)
  })

  it('ending with resume restarts the same tasks on the device that started the break', async () => {
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.startAlongside(b, '')
    const breaks = useBreaksStore()
    await breaks.start()
    vi.advanceTimersByTime(15 * MIN)

    await breaks.end({ resume: true })

    expect(breaks.running).toBeNull()
    expect(breaks.lastBreakEnd).toBe('2026-10-09T09:15:00.000Z')
    expect(timer.runningEntries.map((e) => e.taskId)).toEqual([a, b])
  })

  it('ending with resume on another device resumes nothing there', async () => {
    const [a] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.stopAll() // this device's resume set: [a]
    // started afterwards: a timer start would otherwise end it
    await (await getRepository()).startBreak('device-b', '')
    const breaks = useBreaksStore()
    await breaks.load()

    await breaks.end({ resume: true })

    expect(breaks.running).toBeNull()
    expect(timer.runningEntries).toHaveLength(0)
  })

  it('ending with resume and an empty resume set starts nothing', async () => {
    const breaks = useBreaksStore()
    await breaks.start()
    await breaks.end({ resume: true })
    expect(useTimerStore().runningEntries).toHaveLength(0)
  })

  it('starting work ends a running break at that moment, even one this store never loaded', async () => {
    const [a] = await seedTwoTasks()
    const repo = await getRepository()
    const other = await repo.startBreak('device-b', '') // not in this store
    vi.advanceTimersByTime(10 * MIN)

    await useTimerStore().start(a, '')

    expect(await repo.runningBreak()).toBeNull()
    const [ended] = await repo.listBreaks(...DAY)
    expect(ended.id).toBe(other.id)
    expect(ended.endTime).toBe('2026-10-09T09:10:00.000Z')
  })

  it('starting a timer alongside also ends a running break', async () => {
    const [a] = await seedTwoTasks()
    const repo = await getRepository()
    await repo.startBreak('device-b', '')
    vi.advanceTimersByTime(MIN)
    await useTimerStore().startAlongside(a, '')
    expect(await repo.runningBreak()).toBeNull()
  })

  it('starting work never fails on a break from a device whose clock runs ahead', async () => {
    const [a] = await seedTwoTasks()
    const repo = await getRepository()
    // the other device's clock is a minute ahead: its break starts "in the future"
    vi.setSystemTime(new Date('2026-10-09T09:01:00.000Z'))
    const ahead = await repo.startBreak('device-b', '')
    vi.setSystemTime(new Date('2026-10-09T09:00:00.000Z'))

    await useTimerStore().start(a, '')

    expect(await repo.runningBreak()).toBeNull()
    const [ended] = await repo.listBreaks(...DAY)
    expect(ended.id).toBe(ahead.id)
    expect(ended.endTime).toBe('2026-10-09T09:01:00.001Z') // just after its start
  })

  it('breaks are not work: a day of work and a break totals only the work', async () => {
    const [a] = await seedTwoTasks()
    const timer = useTimerStore()
    const breaks = useBreaksStore()
    await timer.start(a, '')
    vi.advanceTimersByTime(30 * MIN) // work
    await breaks.start()
    vi.advanceTimersByTime(15 * MIN) // break
    await breaks.end({ resume: true })
    vi.advanceTimersByTime(20 * MIN) // work
    await timer.stopAll()

    const tasks = useTasksStore()
    await tasks.loadTotals()
    expect(tasks.totals.get(a)).toBe(50 * 60) // seconds: 30 + 20 minutes
    expect(tasks.todayTotals.get(a)).toBe(50 * 60)
  })
})
