// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useTaskFieldsStore } from './taskFields'

describe('taskFieldsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it("lists a workspace's fields in their order, and only that workspace's", async () => {
    const store = useTaskFieldsStore()
    const ticket = await store.create({ workspaceId: 'w1', label: 'Ticket', type: 'text' })
    await store.create({ workspaceId: 'w1', label: 'Notes', type: 'textarea' })
    await store.create({ workspaceId: 'w2', label: 'Elsewhere', type: 'text' })
    expect(store.forWorkspace('w1').map((f) => f.label)).toEqual(['Ticket', 'Notes'])
    expect(store.lookup.get(ticket.id)?.label).toBe('Ticket')
  })

  it("shows a task its workspace's, its client's and its project's fields, in that order", async () => {
    const store = useTaskFieldsStore()
    await store.create({ workspaceId: 'w1', projectId: 'p1', label: 'Guest', type: 'text' })
    await store.create({ workspaceId: 'w1', clientId: 'c1', label: 'PO number', type: 'text' })
    await store.create({ workspaceId: 'w1', label: 'Ticket', type: 'text' })
    await store.create({ workspaceId: 'w1', projectId: 'p2', label: 'Other project', type: 'text' })
    await store.create({ workspaceId: 'w1', clientId: 'c2', label: 'Other client', type: 'text' })
    const project = { id: 'p1', workspaceId: 'w1', clientId: 'c1' }
    expect(store.forProject(project).map((f) => f.label)).toEqual(['Ticket', 'PO number', 'Guest'])
    expect(store.forProject({ ...project, clientId: null }).map((f) => f.label)).toEqual([
      'Ticket',
      'Guest',
    ])
    // the workspace's own list holds only its own fields
    expect(store.forWorkspace('w1').map((f) => f.label)).toEqual(['Ticket'])
    expect(store.forPlace({ workspaceId: 'w1', clientId: 'c1' }).map((f) => f.label)).toEqual([
      'PO number',
    ])
  })

  it('moves a field and shows the new order', async () => {
    const store = useTaskFieldsStore()
    await store.create({ workspaceId: 'w1', label: 'A', type: 'text' })
    const b = await store.create({ workspaceId: 'w1', label: 'B', type: 'text' })
    await store.move(b.id, 'up')
    expect(store.forWorkspace('w1').map((f) => f.label)).toEqual(['B', 'A'])
  })

  it('renames a field against what was loaded', async () => {
    const store = useTaskFieldsStore()
    const field = await store.create({ workspaceId: 'w1', label: 'Tix', type: 'text' })
    await store.update({ ...field, label: 'Ticket' }, field)
    expect(store.forWorkspace('w1')[0].label).toBe('Ticket')
  })

  it('drops a removed field from the list', async () => {
    const store = useTaskFieldsStore()
    const field = await store.create({ workspaceId: 'w1', label: 'Ticket', type: 'text' })
    await store.remove(field.id)
    expect(store.forWorkspace('w1')).toEqual([])
    expect(store.lookup.has(field.id)).toBe(false)
  })

  it('rethrows a refused create for the caller to show', async () => {
    const store = useTaskFieldsStore()
    await expect(store.create({ workspaceId: 'w1', label: ' ', type: 'text' })).rejects.toThrow()
  })

  it('loads nothing, and throws nothing, when the storage cannot be read', async () => {
    const failing = createMemoryAdapter()
    vi.spyOn(failing, 'listAllTaskFields').mockRejectedValue(new Error('locked'))
    __setRepository(failing)
    const store = useTaskFieldsStore()
    await expect(store.loadAll()).resolves.toBeUndefined()
    expect(store.allItems).toEqual([])
  })
})
