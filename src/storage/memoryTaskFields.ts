// Task fields for the memory adapter: the same behaviour as sql/taskFields.ts.

import type { NewTaskField, TaskField, TaskFieldValue } from '@/domain/types'
import { newTaskFieldSchema, taskFieldConfigSchema } from '@/domain/schemas'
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
>

interface StoredValue extends TaskFieldValue {
  deletedAt: string | null
}

export interface MemoryTaskFields {
  methods: TaskFieldMethods
  /** Whether any text-type value of the task contains `q` (lower case). */
  textMatches(taskId: string, q: string): boolean
  /** A task deleted for good takes its values with it. */
  dropTask(taskId: string): void
  clear(): void
}

const byOrder = (a: TaskField, b: TaskField) =>
  a.workspaceId.localeCompare(b.workspaceId) ||
  a.sortOrder - b.sortOrder ||
  a.createdAt.localeCompare(b.createdAt) ||
  a.id.localeCompare(b.id)

export function createMemoryTaskFields(clock: Clock, ids: IdGen): MemoryTaskFields {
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
      const siblings = listed().filter((s) => s.workspaceId === f.workspaceId)
      const now = clock.nowIso()
      const field: TaskField = {
        id: ids.next(),
        ...f,
        sortOrder: siblings.length ? Math.max(...siblings.map((s) => s.sortOrder)) + 1 : 0,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      fields.set(field.id, field)
      return field
    },
    async updateTaskField(field, baseline) {
      const label = newTaskFieldSchema.shape.label.parse(field.label)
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
      const siblings = listed().filter((f) => f.workspaceId === field.workspaceId)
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
      const current = values.get(id)
      const now = clock.nowIso()
      if (value === null || value.trim() === '') {
        if (current && current.deletedAt === null)
          values.set(id, { ...current, deletedAt: now, updatedAt: now })
        return
      }
      if (current && current.deletedAt === null && current.value === value) return
      values.set(id, { id, taskId, fieldId, value, updatedAt: now, deletedAt: null })
    },
  }

  return {
    methods,
    textMatches(taskId, q) {
      return [...values.values()].some((v) => {
        const type = fields.get(v.fieldId)?.type
        return (
          v.taskId === taskId &&
          v.deletedAt === null &&
          (type === 'text' || type === 'textarea') &&
          v.value.toLowerCase().includes(q)
        )
      })
    },
    dropTask(taskId) {
      for (const v of [...values.values()]) if (v.taskId === taskId) values.delete(v.id)
    },
    clear() {
      fields.clear()
      values.clear()
    },
  }
}
