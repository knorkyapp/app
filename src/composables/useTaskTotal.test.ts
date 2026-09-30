import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'
import { useTaskTotal } from './useTaskTotal'

describe('useTaskTotal', () => {
  let taskId: string

  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: null,
      workspaceId: 'w1',
    })
    taskId = (await repo.createTask({ projectId: p.id, title: 'Alpha' })).id
  })
  afterEach(async () => {
    const timer = useTimerStore()
    await timer.stopAll()
    __setRepository(null)
  })

  it('returns the finished total in ms when nothing is running', () => {
    const tasks = useTasksStore()
    tasks.totals = new Map([[taskId, 90]]) // 90 seconds of finished entries
    const { taskTotalMs } = useTaskTotal()
    expect(taskTotalMs(taskId, Date.now())).toBe(90_000)
  })

  it('returns 0 for a task with no tracked time', () => {
    const { taskTotalMs } = useTaskTotal()
    expect(taskTotalMs('unknown-task', Date.now())).toBe(0)
  })

  it('adds the live credited session while the task runs', async () => {
    const tasks = useTasksStore()
    const timer = useTimerStore()
    tasks.totals = new Map([[taskId, 90]])
    const entry = await timer.start(taskId, '')
    const { taskTotalMs } = useTaskTotal()

    // one shared `now` so this asserts the sum, not the passage of time
    const now = Date.now()
    expect(taskTotalMs(taskId, now)).toBe(90_000 + timer.liveCreditedFor(entry.id, now))
  })
})
