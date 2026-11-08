import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'
import { useTaskTimerActions } from './useTaskTimerActions'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (k: string) => k }) }))

describe('useTaskTimerActions on a to-do', () => {
  let todoId: string

  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Site',
      color: '#00ff00',
      clientId: c.id,
      workspaceId: 'w1',
    })
    todoId = (await repo.createTask({ projectId: p.id, title: 'Call', taskType: 'todo' })).id
    await useTasksStore().loadAll()
  })
  afterEach(() => __setRepository(null))

  it('play and trackAlongside do nothing, and do not throw', async () => {
    const actions = useTaskTimerActions()
    await actions.play(todoId)
    await actions.trackAlongside(todoId)

    expect(useTimerStore().runningEntries).toHaveLength(0)
    expect(actions.pendingStartId.value).toBeNull()
  })

  it('a done to-do does not ask to be reopened and started', async () => {
    await useTasksStore().toggleDone(todoId, true)
    await useTasksStore().loadAll()
    const actions = useTaskTimerActions()
    await actions.play(todoId)
    expect(actions.pendingStartId.value).toBeNull()
  })
})
