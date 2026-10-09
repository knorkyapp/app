import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useBreaksStore } from '@/stores/breaks'
import { useToastsStore } from '@/stores/toasts'
import type { IdleReturn } from './useIdleWatcher'
import { useTimePrompt } from './useTimePrompt'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'device_id') return 'device-a'
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

// The watcher listens to the desktop; the test calls its callback by hand.
let comeBack: (e: IdleReturn) => void = () => {}
vi.mock('./useIdleWatcher', () => ({
  useIdleWatcher: (cb: (e: IdleReturn) => void) => (comeBack = cb),
}))

const DAY = ['2026-10-09T00:00:00.000Z', '2026-10-10T00:00:00.000Z'] as const

async function runningTask(): Promise<string> {
  const repo = await getRepository()
  const p = await repo.createProject({ workspaceId: 'w1', name: 'Website', color: '#00ff00' })
  const t = await repo.createTask({ projectId: p.id, title: 'A' })
  await useTasksStore().loadAll()
  await useTimerStore().start(t.id, '')
  return t.id
}

describe('useTimePrompt — count as break', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-09T09:00:00.000Z'))
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('drops the away time from the task, saves it as a break, and keeps working', async () => {
    const taskId = await runningTask()
    const tp = useTimePrompt()
    vi.setSystemTime(new Date('2026-10-09T10:00:00.000Z'))
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1800 })
    expect(tp.prompt.value).not.toBeNull()

    await tp.countAsBreak()

    const repo = await getRepository()
    const entries = await repo.listEntries({ from: DAY[0], to: DAY[1] })
    const closed = entries.find((e) => e.endTime !== null)
    expect(closed?.endTime).toBe('2026-10-09T09:30:00.000Z')
    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([taskId])
    const breaks = await repo.listBreaks(...DAY)
    expect(breaks).toMatchObject([
      { startTime: '2026-10-09T09:30:00.000Z', endTime: '2026-10-09T10:00:00.000Z' },
    ])
    expect(tp.prompt.value).toBeNull()
  })

  it('a break that cannot be saved is told, and the time stays discarded', async () => {
    await runningTask()
    const tp = useTimePrompt()
    vi.setSystemTime(new Date('2026-10-09T10:00:00.000Z'))
    comeBack({ idleStartIso: '2026-10-09T09:30:00.000Z', awaySeconds: 1800 })
    vi.spyOn(useBreaksStore(), 'record').mockRejectedValue(new Error('disk full'))

    await tp.countAsBreak()

    expect(useToastsStore().items.map((t) => t.message)).toEqual([
      'The break could not be saved: disk full',
    ])
    expect(tp.prompt.value).toBeNull()
  })
})
