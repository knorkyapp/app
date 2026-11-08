import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { createTestSqlRepository } from '@/storage/sql/testing/testRepository'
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
  await useTasksStore().loadAll() // resume skips tasks it cannot see, as Play does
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

  it('records a finished break for this device and counts from its end', async () => {
    const breaks = useBreaksStore()
    const b = await breaks.record('2026-10-09T08:30:00.000Z', '2026-10-09T08:50:00.000Z')
    expect(b).toMatchObject({ ownerDeviceId: 'device-a', endTime: '2026-10-09T08:50:00.000Z' })
    expect(breaks.lastBreakEnd).toBe('2026-10-09T08:50:00.000Z')
    expect(breaks.running).toBeNull()
  })

  it('a refused record says why and rethrows', async () => {
    const breaks = useBreaksStore()
    await expect(
      breaks.record('2026-10-09T08:30:00.000Z', '2026-10-09T08:30:00.000Z'),
    ).rejects.toThrow()
    expect(breaks.error).toMatch('endTime must be after startTime')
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

describe('breaks store — edge cases', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-09T09:00:00.000Z'))
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('resumes only what ran when the break began, not a task paused earlier', async () => {
    const [a] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.stopAll() // a plain pause: A stays in the resume set
    vi.advanceTimersByTime(60 * MIN)
    const breaks = useBreaksStore()
    await breaks.start() // nothing runs now
    vi.advanceTimersByTime(30 * MIN)

    await breaks.end({ resume: true })

    expect(timer.runningEntries).toHaveLength(0)
  })

  it('resume skips a task marked done during the break', async () => {
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.startAlongside(b, '')
    const breaks = useBreaksStore()
    await breaks.start()
    vi.advanceTimersByTime(10 * MIN)
    await (await getRepository()).setTaskDone(b, true) // on the phone, say
    await useTasksStore().loadAll()

    await breaks.end({ resume: true })

    expect(timer.runningEntries.map((e) => e.taskId)).toEqual([a])
    expect(useTasksStore().lookup.get(b)?.done).toBe(true)
  })

  it('resume joins a task already back on another device instead of stopping it', async () => {
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.startAlongside(b, '')
    const breaks = useBreaksStore()
    await breaks.start()
    vi.advanceTimersByTime(10 * MIN)
    const repo = await getRepository()
    await repo.startTimer(b, '', 'device-b') // B goes on elsewhere
    await timer.init() // what launch and every sync download do: re-read the running set

    await breaks.end({ resume: true })

    const running = await repo.getRunningEntries()
    expect(running.map((e) => [e.taskId, e.ownerDeviceId])).toEqual([
      [b, 'device-b'], // kept, and never a second entry for it
      [a, 'device-a'],
    ])
  })

  it('a break tapped here while another device’s break runs still stops work here', async () => {
    const [a] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    vi.advanceTimersByTime(MIN)
    await (await getRepository()).startBreak('device-b', '') // synced, not via a timer start

    await useBreaksStore().start()

    expect(timer.runningEntries).toHaveLength(0)
  })

  it('a double tap starts one break and throws nothing', async () => {
    const breaks = useBreaksStore()
    const results = await Promise.allSettled([breaks.start(), breaks.start()])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(await (await getRepository()).listBreaks(...DAY)).toHaveLength(1)
  })

  it('two running breaks from two offline devices are all ended by starting work', async () => {
    // only sync can bring two: each device allowed its own while offline
    const repo = createTestSqlRepository()
    __setRepository(repo)
    const ws = await repo.createWorkspace({ name: 'WS', color: '#000000' })
    const p = await repo.createProject({ workspaceId: ws.id, name: 'Website', color: '#00ff00' })
    const a = (await repo.createTask({ projectId: p.id, title: 'A' })).id
    await useTasksStore().loadAll()
    const insert = repo.database.prepare(
      'INSERT INTO breaks (id, start_time, owner_device_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    )
    for (const [id, dev] of [
      ['b-1', 'device-b'],
      ['b-2', 'device-c'],
    ]) {
      insert.run(id, '2026-10-09T08:50:00.000Z', dev, 't', 't')
    }

    await useTimerStore().start(a, '')

    expect(await repo.runningBreak()).toBeNull()
    expect((await repo.listBreaks(...DAY)).map((b) => b.endTime)).toEqual([
      '2026-10-09T09:00:00.000Z',
      '2026-10-09T09:00:00.000Z',
    ])
  })

  it('ending acts on storage: a break another device already ended keeps its end', async () => {
    const repo = await getRepository()
    const breaks = useBreaksStore()
    const b = await breaks.start() // laptop: break at 09:00
    vi.advanceTimersByTime(30 * MIN)
    await repo.endBreak(b.id, '2026-10-09T09:30:00.000Z') // phone ended it; laptop not reloaded
    vi.advanceTimersByTime(10 * MIN)

    await breaks.end()

    const [kept] = await repo.listBreaks(...DAY)
    expect(kept.endTime).toBe('2026-10-09T09:30:00.000Z')
    expect(breaks.running).toBeNull()
    expect(breaks.lastBreakEnd).toBe('2026-10-09T09:30:00.000Z')
  })

  it('ending finds a synced break this store has not loaded', async () => {
    const repo = await getRepository()
    await repo.startBreak('device-b', '')
    vi.advanceTimersByTime(5 * MIN)

    await useBreaksStore().end()

    expect(await repo.runningBreak()).toBeNull()
  })

  it('a failing break layer does not stop work from starting', async () => {
    const [a] = await seedTwoTasks()
    const repo = await getRepository()
    await repo.startBreak('device-b', '')
    vi.advanceTimersByTime(MIN)
    vi.spyOn(repo, 'endBreak').mockRejectedValue(new Error('disk full'))

    await useTimerStore().start(a, '')

    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([a])
    expect(useBreaksStore().error).toBe('disk full')
  })

  it('a failed start says why and rethrows', async () => {
    const repo = await getRepository()
    vi.spyOn(repo, 'startBreak').mockRejectedValue(new Error('disk full'))
    const breaks = useBreaksStore()
    await expect(breaks.start()).rejects.toThrow('disk full')
    expect(breaks.error).toBe('disk full')
  })

  it('break end does not resume a todo', async () => {
    const [a, b] = await seedTwoTasks()
    const timer = useTimerStore()
    await timer.start(a, '')
    await timer.startAlongside(b, '')
    const breaks = useBreaksStore()
    await breaks.start()
    await ((await getRepository()) as MemoryRepository).setTaskType(a, 'todo')
    await useTasksStore().loadAll()

    await breaks.end({ resume: true })

    expect(timer.runningEntries.map((e) => e.taskId)).toEqual([b])
  })
})
