import { tracksTime } from '@/domain/taskTypes'
import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'

/**
 * A task group's own play button: start every open task in the group at once,
 * or stop them all once they all run. Starting is a switch, like any start —
 * timers outside the group stop — so the group is what runs afterwards.
 * Stopping leaves timers outside the group running.
 */
export function useGroupTimer(reloadTotals: () => Promise<void>) {
  const tasks = useTasksStore()
  const timer = useTimerStore()

  /** The head first, then its children; done ones and to-dos are not started. */
  function openTaskIds(headId: string): string[] {
    const head = tasks.lookup.get(headId)
    return (head ? [head, ...tasks.siblingsOf(headId, head.projectId)] : [])
      .filter((t) => !t.done && tracksTime(t.taskType))
      .map((t) => t.id)
  }

  /** Whether the group has an open task that holds time; if not it gets no play button. */
  function hasTimedTasks(headId: string): boolean {
    return openTaskIds(headId).length > 0
  }

  function isGroupRunning(headId: string): boolean {
    const ids = openTaskIds(headId)
    return ids.length > 0 && ids.every((id) => timer.isTaskRunning(id))
  }

  async function playGroup(headId: string) {
    const ids = openTaskIds(headId)
    if (isGroupRunning(headId)) {
      const inGroup = timer.runningEntries.filter((e) => ids.includes(e.taskId))
      for (const entry of inGroup) await timer.stop(entry.id)
    } else {
      await timer.resumeTasks(ids)
    }
    await reloadTotals()
  }

  return { isGroupRunning, playGroup, hasTimedTasks }
}
