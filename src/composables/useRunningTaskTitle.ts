import { computed, type ComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'

/**
 * The running task for a window or tab title: the oldest running timer's task,
 * then "+N" for the other running timers. Null while no timer runs.
 */
export function useRunningTaskTitle(): ComputedRef<string | null> {
  const timer = useTimerStore()
  const tasks = useTasksStore()
  const { t } = useI18n()

  return computed(() => {
    const p = timer.primaryEntry
    if (!p) return null
    const title = tasks.lookup.get(p.taskId)?.title ?? t('common.unnamedTask')
    const extra = timer.runningEntries.length - 1
    return extra > 0 ? `${title} +${extra}` : title
  })
}
