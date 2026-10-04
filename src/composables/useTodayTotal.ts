import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'
import { useElapsed } from '@/composables/useElapsed'

/**
 * Today's worked time across every task — finished entries plus the live,
 * credited share of whatever is running — and the same broken down per task,
 * longest first. Lifted out of the player so the title bar can show the day
 * total whether or not there is a task to play.
 */
export function useTodayTotal() {
  const tasks = useTasksStore()
  const { t } = useI18n()
  const timer = useTimerStore()

  // a single rAF "now" drives the live share while anything runs
  const { elapsedMs } = useElapsed(() => (timer.runningEntries.length ? 0 : null))
  const now = computed(() => {
    void elapsedMs.value // depend on the rAF tick
    return Date.now()
  })

  const todayTotalMs = computed(() => {
    let ms = 0
    for (const secs of tasks.todayTotals.values()) ms += secs * 1000
    return ms + timer.totalLiveCreditedMs(now.value)
  })

  const todayByTask = computed(() => {
    const map = new Map<string, number>()
    for (const [id, secs] of tasks.todayTotals) map.set(id, secs * 1000)
    for (const e of timer.runningEntries) {
      map.set(e.taskId, (map.get(e.taskId) ?? 0) + timer.liveCreditedFor(e.id, now.value))
    }
    return [...map.entries()]
      .map(([taskId, ms]) => ({
        taskId,
        title: tasks.lookup.get(taskId)?.title ?? t('common.unnamedTask'),
        ms,
      }))
      .filter((r) => r.ms > 0)
      .sort((a, b) => b.ms - a.ms)
  })

  return { todayTotalMs, todayByTask }
}
