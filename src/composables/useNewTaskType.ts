import { ref, watch, type Ref } from 'vue'
import type { Project } from '@/domain/types'
import { DEFAULT_TASK_TYPE, isTaskType, type TaskType } from '@/domain/taskTypes'

/**
 * The type the new-task dialog will create. It starts at the chosen project's
 * default and goes back to the default of whichever project is chosen next:
 * a type flipped for one project does not follow the user to another. A
 * project not made yet (a client's "no project") and a default this app does
 * not know both start at the app's default.
 */
export function useNewTaskType(projectId: Ref<string>, projects: () => Project[]) {
  const defaultOf = (id: string): TaskType => {
    const wanted = projects().find((p) => p.id === id)?.defaultTaskType
    return isTaskType(wanted) ? wanted : DEFAULT_TASK_TYPE
  }
  const taskType = ref<TaskType>(defaultOf(projectId.value))
  watch(projectId, (id) => {
    taskType.value = defaultOf(id)
  })
  return taskType
}
