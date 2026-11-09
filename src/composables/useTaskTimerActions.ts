import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'
import { useEntriesStore } from '@/stores/entries'
import { useToastsStore } from '@/stores/toasts'
import { usePlanStore } from '@/stores/plan'
import { useElapsed } from '@/composables/useElapsed'
import { useGroupTimer } from '@/composables/useGroupTimer'
import type { Task } from '@/domain/types'
import { tracksTime } from '@/domain/taskTypes'
import { clockNow } from '@/utils/clock'

/** Today, local midnight to midnight, as the entries store asks for it. */
export function todayRange(): { from: string; to: string } {
  const now = new Date(clockNow())
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return { from: start.toISOString(), to: end.toISOString() }
}

/**
 * The tasks page's timer controls: starting, stopping and completing tasks
 * from their cards, and the live totals the cards show.
 */
export function useTaskTimerActions() {
  const tasks = useTasksStore()
  const timer = useTimerStore()
  const entries = useEntriesStore()
  const toasts = useToastsStore()
  const { t } = useI18n()

  // Drive a reactive `now` via a single rAF loop so all task totals tick together.
  // We tick whenever *any* timer is running (not just the primary one) so parallel
  // task cards update at the divided rate via liveCreditedFor.
  const { elapsedMs: tick } = useElapsed(() => (timer.runningEntries.length > 0 ? 0 : null))
  const now = computed<number>(() => {
    void tick.value // subscribe to the rAF loop
    return clockNow()
  })

  const anyRunning = computed(() => timer.runningEntries.length > 0)
  // 2+ timers run in parallel -> time is credited at a divided rate
  const parallel = computed(() => timer.runningEntries.length > 1)
  const isRunning = (taskId: string) => timer.isTaskRunning(taskId)

  function totalMs(taskId: string): number {
    const committed = (tasks.totals.get(taskId) ?? 0) * 1000
    // While this task's timer runs, add only its credited share (divided rate for parallel).
    const runningEntry = timer.runningEntries.find((e) => e.taskId === taskId)
    if (!runningEntry) return committed
    return committed + timer.liveCreditedFor(runningEntry.id, now.value)
  }

  async function reloadTotals() {
    await Promise.all([tasks.loadTotals(), entries.load(todayRange()), tasks.loadAll()])
  }

  // a completed task pending a "reopen and start?" confirmation (null = no prompt)
  const pendingStartId = ref<string | null>(null)

  async function play(taskId: string) {
    // a to-do holds no time; no control offers it, and storage would refuse anyway
    const task = tasks.lookup.get(taskId)
    if (task && !tracksTime(task.taskType)) return
    if (timer.isTaskRunning(taskId)) {
      const e = timer.runningEntries.find((x) => x.taskId === taskId)
      if (e) await timer.stop(e.id)
      await reloadTotals()
      return
    }
    // starting a completed task asks first before reopening it; non-done tasks start directly
    if (tasks.lookup.get(taskId)?.done) {
      pendingStartId.value = taskId
      return
    }
    await timer.start(taskId, '')
    await reloadTotals()
  }
  async function confirmStart() {
    const id = pendingStartId.value
    pendingStartId.value = null
    if (!id) return
    await timer.start(id, '') // reactivates + starts (shared logic in the timer store)
    await reloadTotals()
  }
  function cancelStart() {
    pendingStartId.value = null
  }
  async function trackAlongside(taskId: string) {
    const task = tasks.lookup.get(taskId)
    if (task && !tracksTime(task.taskType)) return
    await timer.startAlongside(taskId, '')
    await reloadTotals()
  }

  async function undoDone(taskId: string) {
    await tasks.toggleDone(taskId, false)
    await tasks.loadAll()
  }
  async function toggleDone(task: Task) {
    const wasDone = task.done
    // a read-only task keeps its timer: stopping it first would end the time and then refuse the rest
    const plan = usePlanStore()
    if (!plan.allows(() => plan.guardTask(task.id))) return
    // marking a running task done: stop only THIS task's timer, not parallel ones
    if (!wasDone && timer.isTaskRunning(task.id)) {
      const entry = timer.runningEntries.find((e) => e.taskId === task.id)
      if (entry) await timer.stop(entry.id)
      await reloadTotals()
    }
    await tasks.toggleDone(task.id, !wasDone)
    await tasks.loadAll()
    // offer an undo when a task is completed (it leaves the active list)
    if (!wasDone) {
      toasts.show({
        message: t('tasks.markedDone', { title: task.title }),
        actionLabel: t('common.undo'),
        onAction: () => void undoDone(task.id),
      })
    }
  }

  return {
    anyRunning,
    parallel,
    isRunning,
    totalMs,
    pendingStartId,
    play,
    confirmStart,
    cancelStart,
    trackAlongside,
    ...useGroupTimer(reloadTotals),
    toggleDone,
  }
}
