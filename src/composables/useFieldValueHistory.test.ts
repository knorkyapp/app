import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, type ComputedRef } from 'vue'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import type { Task } from '@/domain/types'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useProjectsStore } from '@/stores/projects'
import { useTaskFieldsStore } from '@/stores/taskFields'
import { useFieldValueHistory } from './useFieldValueHistory'

function setup(task: Task) {
  let history!: ComputedRef<ReturnType<typeof useFieldValueHistory>['value']>
  mount(
    defineComponent({
      setup() {
        history = useFieldValueHistory(() => task)
        return () => null
      },
    }),
    { global: { plugins: [i18n] } },
  )
  return history
}

let repo: MemoryRepository

describe('useFieldValueHistory', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
  })

  it("names each of the workspace's fields and puts its values in words", async () => {
    const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
    const project = await repo.createProject({ workspaceId: ws.id, name: 'P', color: '#000000' })
    const task = await repo.createTask({ projectId: project.id, title: 'T' })
    const ticket = await repo.createTaskField({ workspaceId: ws.id, label: 'Ticket', type: 'text' })
    const prio = await repo.createTaskField({
      workspaceId: ws.id,
      label: 'Priority',
      type: 'select',
      config: { options: [{ id: 'o1', label: 'High' }] },
    })
    await useProjectsStore().loadAll()
    await useTaskFieldsStore().loadAll()

    const history = setup(task)
    expect(history.value.map((f) => [f.rowId, f.name])).toEqual([
      [`${task.id}:${ticket.id}`, 'Ticket'],
      [`${task.id}:${prio.id}`, 'Priority'],
    ])
    const [text, select] = history.value
    expect(text.show('ABC-1')).toBe('ABC-1')
    expect(text.show(null)).toBe('empty')
    expect(select.show('o1')).toBe('High')
    expect(select.show('gone')).toBe('gone')
  })
})
