import { inject, provide, type InjectionKey, type Ref } from 'vue'
import type { Task } from '@/domain/types'
import type { DropZone } from '@/composables/useTaskDrag'

/**
 * What every card on the tasks page needs from the page: the timer state and
 * the page-level actions a card's buttons lead to. Provided once by the page
 * rather than threaded through each list component as props and events.
 */
export interface TaskListContext {
  anyRunning: Ref<boolean>
  parallel: Ref<boolean>
  isRunning(taskId: string): boolean
  totalMs(taskId: string): number
  /** Dragging sets a task's place: only while the list is in its own order. */
  canDrag: Ref<boolean>
  draggingId: Ref<string | null>
  dragOverId: Ref<string | null>
  dragZone: Ref<DropZone>
  dragStart(e: DragEvent, task: Task): void
  dragOver(e: DragEvent, task: Task): void
  drop(task: Task): void
  dragEnd(): void
  rename(task: Task, title: string): void
  play(taskId: string): void
  trackAlongside(taskId: string): void
  isGroupRunning(headId: string): boolean
  playGroup(headId: string): void
  hasTimedTasks(headId: string): boolean
  info(task: Task): void
  editTime(task: Task): void
  toggleDone(task: Task): void
  ungroup(task: Task): void
}

const KEY: InjectionKey<TaskListContext> = Symbol('taskList')

export function provideTaskList(context: TaskListContext): void {
  provide(KEY, context)
}

export function useTaskList(): TaskListContext {
  const context = inject(KEY)
  if (!context) throw new Error('a task list card was rendered outside the tasks page')
  return context
}
