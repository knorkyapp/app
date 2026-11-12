// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useEntriesStore } from './entries'

describe('entriesStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('loads entries within a date range', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'P', color: '#00ff00' })
    const t = await repo.createTask({ projectId: p.id, title: 'T' })
    const e = await repo.startTimer(t.id, 'x', 'test-device')
    await repo.stopTimer(e.id, 0)

    const entries = useEntriesStore()
    await entries.load({ from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z' })
    expect(entries.items).toHaveLength(1)
  })

  it('updates and removes an entry', async () => {
    const repo = await getRepository()
    const p = await repo.createProject({ workspaceId: 'w1', name: 'P', color: '#00ff00' })
    const t = await repo.createTask({ projectId: p.id, title: 'T' })
    const e = await repo.startTimer(t.id, 'x', 'test-device')
    await repo.stopTimer(e.id, 0)

    const entries = useEntriesStore()
    const range = { from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z' }
    await entries.load(range)
    const loaded = entries.items[0]
    const id = loaded.id

    await entries.update(
      id,
      {
        startTime: '2026-06-04T08:00:00.000Z',
        endTime: '2026-06-04T09:00:00.000Z',
        note: 'edited',
      },
      {
        startTime: loaded.startTime,
        endTime: loaded.endTime,
        note: loaded.note,
        taskId: loaded.taskId,
      },
      range,
    )
    expect(entries.items.find((x) => x.id === id)?.note).toBe('edited')

    await entries.remove(id, range)
    expect(entries.items.find((x) => x.id === id)).toBeUndefined()
  })
})
