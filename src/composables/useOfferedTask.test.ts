// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTasksStore } from '@/stores/tasks'
import { useOfferedTask } from './useOfferedTask'

describe('useOfferedTask', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  async function seed(taskType?: 'todo') {
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'Site', color: '#00ff00' })
    const t = await repo.createTask({ projectId: p.id, title: 'T', taskType })
    await useTasksStore().loadAll()
    return t.id
  }

  it('offers an open timed task', async () => {
    expect(useOfferedTask()(await seed())).toBe(true)
  })

  it('a todo is not offered', async () => {
    expect(useOfferedTask()(await seed('todo'))).toBe(false)
  })

  it('a task type the app does not know is not offered', async () => {
    const id = await seed()
    await ((await getRepository()) as MemoryRepository).setTaskType(id, 'later-kind')
    await useTasksStore().loadAll()
    expect(useOfferedTask()(id)).toBe(false)
  })
})
