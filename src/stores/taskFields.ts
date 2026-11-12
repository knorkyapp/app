import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { NewTaskField, Project, TaskField } from '@/domain/types'
import { createLogger } from '@/utils/log'

const log = createLogger('task-fields')

/** Where a field belongs: a workspace, or one of its clients or projects. */
export interface FieldPlace {
  workspaceId: string
  clientId?: string | null
  projectId?: string | null
}

/**
 * Every task field, of workspaces, clients and projects: the definitions, not
 * the values. Each mutation reloads the list; a refused one is rethrown for
 * the caller to show.
 */
export const useTaskFieldsStore = defineStore('taskFields', () => {
  const allItems = ref<TaskField[]>([]) // by workspace, then order within each place
  const lookup = ref<Map<string, TaskField>>(new Map())

  // Called from many places without waiting (on mount, after sync): a failed
  // read keeps what was shown and is logged, never thrown into the void.
  async function loadAll() {
    try {
      const all = await (await getRepository()).listAllTaskFields()
      allItems.value = all
      lookup.value = new Map(all.map((f) => [f.id, f]))
    } catch (e) {
      log.error('could not load the task fields', e)
    }
  }

  /** The fields of exactly this place, in their order. */
  function forPlace(place: FieldPlace): TaskField[] {
    const clientId = place.clientId ?? null
    const projectId = place.projectId ?? null
    return allItems.value.filter(
      (f) =>
        f.workspaceId === place.workspaceId && f.clientId === clientId && f.projectId === projectId,
    )
  }

  /** The workspace's own fields: those every task in it shows. */
  function forWorkspace(workspaceId: string): TaskField[] {
    return forPlace({ workspaceId })
  }

  /**
   * What a task in `project` shows: its workspace's fields, then its client's,
   * then the project's own.
   */
  function forProject(project: Pick<Project, 'id' | 'workspaceId' | 'clientId'>): TaskField[] {
    const { workspaceId } = project
    return [
      ...forPlace({ workspaceId }),
      ...(project.clientId ? forPlace({ workspaceId, clientId: project.clientId }) : []),
      ...forPlace({ workspaceId, projectId: project.id }),
    ]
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

  return {
    allItems,
    lookup,
    loadAll,
    forPlace,
    forWorkspace,
    forProject,
    create,
    update,
    move,
    remove,
  }
})
