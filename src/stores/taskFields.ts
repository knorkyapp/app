import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { NewTaskField, TaskField } from '@/domain/types'

/**
 * Every workspace's task fields: the definitions, not the values. Each
 * mutation reloads the list; a refused one is rethrown for the caller to show.
 */
export const useTaskFieldsStore = defineStore('taskFields', () => {
  const allItems = ref<TaskField[]>([]) // by workspace, then order
  const lookup = ref<Map<string, TaskField>>(new Map())

  async function loadAll() {
    const repo = await getRepository()
    const all = await repo.listAllTaskFields()
    allItems.value = all
    lookup.value = new Map(all.map((f) => [f.id, f]))
  }

  /** The workspace's fields, in their order. */
  function forWorkspace(workspaceId: string): TaskField[] {
    return allItems.value.filter((f) => f.workspaceId === workspaceId)
  }

  async function create(input: NewTaskField): Promise<TaskField> {
    const created = await (await getRepository()).createTaskField(input)
    await loadAll()
    return created
  }

  async function update(field: TaskField, baseline: TaskField): Promise<TaskField> {
    const saved = await (await getRepository()).updateTaskField(field, baseline)
    await loadAll()
    return saved
  }

  async function move(id: string, direction: 'up' | 'down'): Promise<void> {
    await (await getRepository()).moveTaskField(id, direction)
    await loadAll()
  }

  async function remove(id: string): Promise<void> {
    await (await getRepository()).deleteTaskField(id)
    await loadAll()
  }

  return { allItems, lookup, loadAll, forWorkspace, create, update, move, remove }
})
