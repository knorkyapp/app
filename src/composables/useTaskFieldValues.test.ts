import { describe, it, expect, beforeEach, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useSyncStore } from '@/stores/sync'
import { usePlanStore } from '@/stores/plan'
import { readOnlyWorld } from '@/capabilities/testing/readOnlyWorld'
import { useTaskFieldValues } from './useTaskFieldValues'

let repo: MemoryRepository

async function seed() {
  const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
  const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#000000' })
  const a = await repo.createTask({ projectId: project.id, title: 'A' })
  const b = await repo.createTask({ projectId: project.id, title: 'B' })
  const field = await repo.createTaskField({ workspaceId: ws.id, label: 'Ticket', type: 'text' })
  await repo.setTaskFieldValue(a.id, field.id, 'A-1')
  await repo.setTaskFieldValue(b.id, field.id, 'B-1')
  return { a: a.id, b: b.id, field: field.id }
}

function mount(taskId: () => string) {
  const scope = effectScope()
  const api = scope.run(() => useTaskFieldValues(taskId))!
  return { ...api, stop: () => scope.stop() }
}

describe('useTaskFieldValues', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
  })

  it("loads the task's values, and the other task's when the task changes", async () => {
    const { a, b, field } = await seed()
    const id = ref(a)
    const { values, stop } = mount(() => id.value)
    await flushPromises()
    expect(values.value.get(field)).toBe('A-1')
    id.value = b
    await nextTick()
    await flushPromises()
    expect(values.value.get(field)).toBe('B-1')
    stop()
  })

  it("loads again when another device's change arrives", async () => {
    const { a, field } = await seed()
    const { values, stop } = mount(() => a)
    await flushPromises()
    await repo.setTaskFieldValue(a, field, 'A-2')
    useSyncStore().revision++
    await nextTick()
    await flushPromises()
    expect(values.value.get(field)).toBe('A-2')
    stop()
  })

  it('clears a value', async () => {
    const { a, field } = await seed()
    const { values, set, stop } = mount(() => a)
    await flushPromises()
    await set(field, null)
    expect(values.value.has(field)).toBe(false)
    stop()
  })

  it('shows no values, and throws nothing, when they cannot be read', async () => {
    const { a } = await seed()
    vi.spyOn(repo, 'listTaskFieldValues').mockRejectedValue(new Error('locked'))
    const { values, reload, stop } = mount(() => a)
    await expect(reload()).resolves.toBeUndefined()
    expect(values.value.size).toBe(0)
    stop()
  })

  it('writes nothing on a read-only task, and opens the upgrade window', async () => {
    const { readOnlyTask, newer, applyPlan } = await readOnlyWorld()
    await applyPlan()
    const field = await repo.createTaskField({
      workspaceId: newer.id,
      label: 'Ticket',
      type: 'text',
    })
    const { values, set, stop } = mount(() => readOnlyTask.id)
    await flushPromises()
    const write = vi.spyOn(repo, 'setTaskFieldValue')

    await set(field.id, 'X-1')

    expect(write).not.toHaveBeenCalled()
    expect(values.value.has(field.id)).toBe(false)
    expect(usePlanStore().upgradeFor).toBe('read-only')
    stop()
  })
})
