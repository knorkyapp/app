import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'

/**
 * Lifetime tracked time on a task: its finished entries plus the live credited
 * session while it runs. Shared by the NowPlaying recent list and the task page
 * player so the two can never disagree about a task's total.
 */
export function useTaskTotal(): { taskTotalMs: (taskId: string, now: number) => number } {
  const tasks = useTasksStore()
  const timer = useTimerStore()

  function taskTotalMs(taskId: string, now: number): number {
    const finished = (tasks.totals.get(taskId) ?? 0) * 1000
    const running = timer.runningEntries.find((e) => e.taskId === taskId)
    return finished + (running ? timer.liveCreditedFor(running.id, now) : 0)
  }

  return { taskTotalMs }
}
