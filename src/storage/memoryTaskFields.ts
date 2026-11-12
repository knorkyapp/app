// Task fields for the memory adapter: the same behaviour as sql/taskFields.ts.

import type { NewTaskField, TaskField, TaskFieldValue } from '@/domain/types'
import { newTaskFieldSchema, taskFieldConfigSchema, taskFieldLabelSchema } from '@/domain/schemas'
import type { Clock, IdGen, Repository } from './Repository'

type TaskFieldMethods = Pick<
  Repository,
  | 'listAllTaskFields'
  | 'createTaskField'
  | 'updateTaskField'
  | 'moveTaskField'
  | 'deleteTaskField'
  | 'listTaskFieldValues'
  | 'setTaskFieldValue'
  | 'taskIdsWithFieldText'
>

interface StoredValue extends TaskFieldValue {
  deletedAt: string | null
}

export interface MemoryTaskFields {
  methods: TaskFieldMethods
  /** A task deleted for good takes its values with it. */
  dropTask(taskId: string): void
  clear(): void
}

/** Where a task sits, for which client's and project's fields it shows. */
export type TaskPlace = (
  taskId: string,
) => { workspaceId: string; projectId: string; clientId: string | null } | null

/** Same workspace, client and project: the fields one place numbers. */
const samePlace = (a: TaskField, b: TaskField) =>
  a.workspaceId === b.workspaceId && a.clientId === b.clientId && a.projectId === b.projectId

const byOrder = (a: TaskField, b: TaskField) =>
  a.workspaceId.localeCompare(b.workspaceId) ||
  a.sortOrder - b.sortOrder ||
  a.createdAt.localeCompare(b.createdAt) ||
  a.id.localeCompare(b.id)

export function createMemoryTaskFields(
  clock: Clock,
  ids: IdGen,
  placeOf: TaskPlace,
): MemoryTaskFields {
  const fields = new Map<string, TaskField>()
  const values = new Map<string, StoredValue>()

  function liveField(id: string): TaskField {
    const f = fields.get(id)
    if (!f || f.deletedAt !== null) throw new Error(`task field ${id} not found`)
    return f
  }
  const listed = () => [...fields.values()].filter((f) => f.deletedAt === null).sort(byOrder)

  const methods: TaskFieldMethods = {
    async listAllTaskFields() {
      return listed()
    },
    async createTaskField(input: NewTaskField) {
      const f = newTaskFieldSchema.parse(input)
      const now = clock.nowIso()
      const draft: TaskField = {
        id: ids.next(),
        ...f,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      const siblings = listed().filter((s) => samePlace(s, draft))
      const field: TaskField = {
        ...draft,
        sortOrder: siblings.length ? Math.max(...siblings.map((s) => s.sortOrder)) + 1 : 0,
      }
      fields.set(field.id, field)
      return field
    },
    async updateTaskField(field, baseline) {
      const label = taskFieldLabelSchema.parse(field.label)
      const config = taskFieldConfigSchema.parse(field.config)
      const current = liveField(field.id)
      const patch: Partial<TaskField> = {}
      if (label !== baseline.label) patch.label = label
      if (JSON.stringify(config) !== JSON.stringify(baseline.config)) patch.config = config
      if (Object.keys(patch).length === 0) return current
      const next = { ...current, ...patch, updatedAt: clock.nowIso() }
      fields.set(next.id, next)
      return next
    },
    async moveTaskField(id, direction) {
      const field = liveField(id)
      const siblings = listed().filter((f) => samePlace(f, field))
      const from = siblings.findIndex((f) => f.id === id)
      const to = direction === 'up' ? from - 1 : from + 1
      if (to < 0 || to >= siblings.length) return
      const order = siblings.slice()
      ;[order[from], order[to]] = [order[to], order[from]]
      const now = clock.nowIso()
      order.forEach((f, index) => {
        if (f.sortOrder !== index) fields.set(f.id, { ...f, sortOrder: index, updatedAt: now })
      })
    },
    async deleteTaskField(id) {
      const field = liveField(id)
      const now = clock.nowIso()
      fields.set(id, { ...field, deletedAt: now, updatedAt: now })
    },
    async listTaskFieldValues(taskId) {
      return [...values.values()]
        .filter((v) => v.taskId === taskId && v.deletedAt === null)
        .sort((a, b) => a.fieldId.localeCompare(b.fieldId))
        .map(({ id, taskId, fieldId, value, updatedAt }) => ({
          id,
          taskId,
          fieldId,
          value,
          updatedAt,
        }))
    },
    async setTaskFieldValue(taskId, fieldId, value) {
      const id = `${taskId}:${fieldId}`
      // cleared values are removed, as in sql/taskFields.ts
      if (value === null || value.trim() === '') {
        values.delete(id)
        return
      }
      if (values.get(id)?.value === value) return
      values.set(id, { id, taskId, fieldId, value, updatedAt: clock.nowIso(), deletedAt: null })
    },
    async taskIdsWithFieldText(query) {
      const q = query.trim().toLowerCase()
      if (!q) return []
      const found = [...values.values()].filter((v) => {
        const field = fields.get(v.fieldId)
        const place = placeOf(v.taskId)
        return (
          v.deletedAt === null &&
          field?.deletedAt === null &&
          (field.type === 'text' || field.type === 'textarea') &&
          place !== null &&
          field.workspaceId === place.workspaceId &&
          (field.projectId === null || field.projectId === place.projectId) &&
          (field.clientId === null || field.clientId === place.clientId) &&
          v.value.toLowerCase().includes(q)
        )
      })
      return [...new Set(found.map((v) => v.taskId))]
    },
  }

  return {
    methods,
    dropTask(taskId) {
      for (const v of [...values.values()]) if (v.taskId === taskId) values.delete(v.id)
    },
    clear() {
      fields.clear()
      values.clear()
    },
  }
}
