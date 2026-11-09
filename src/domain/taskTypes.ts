/**
 * Task types. A `timed` task can hold time entries; a `todo` task is only
 * ever done or not done and can never hold time. The type is fixed when the
 * task is created.
 */
const TYPE_TABLE = {
  timed: { tracksTime: true },
  todo: { tracksTime: false },
} as const

export type TaskType = keyof typeof TYPE_TABLE

/** The order the UI lists the types in. */
export const TASK_TYPES: readonly TaskType[] = ['timed', 'todo']

export const DEFAULT_TASK_TYPE: TaskType = 'timed'

export function isTaskType(value: unknown): value is TaskType {
  return typeof value === 'string' && Object.hasOwn(TYPE_TABLE, value)
}

/** Whether a task of this type can hold time. A type this app does not know (synced from a newer app) does not. */
export function tracksTime(taskType: string): boolean {
  return isTaskType(taskType) && TYPE_TABLE[taskType].tracksTime
}
