import { onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTauri } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useSettingsStore } from '@/stores/settings'
import { clockNow } from '@/utils/clock'
import { createLogger } from '@/utils/log'
import {
  isLongTimerHours,
  readNotifiedTimers,
  timersDueForNotice,
  writeNotifiedTimers,
} from '@/utils/longTimerNotice'

const log = createLogger('notifications')

/** A hidden window slows its timers to about this anyway. */
const CHECK_INTERVAL_MS = 60_000

/**
 * Desktop only: one Windows message per timer that has run past the hours set
 * in Settings, in case it was forgotten. Runs while the window is in the tray.
 */
export function useLongTimerNotice(): void {
  const timer = useTimerStore()
  const tasks = useTasksStore()
  const settings = useSettingsStore()
  const { t } = useI18n()

  if (!isTauri()) return

  const notified = readNotifiedTimers()

  async function messageText(hours: number, taskIds: readonly string[]): Promise<string> {
    // At launch a timer is known before the task list is read.
    if (!tasks.lookup.has(taskIds[0])) await tasks.loadAll()
    const title = tasks.lookup.get(taskIds[0])?.title ?? t('common.unnamedTask')
    const task = taskIds.length > 1 ? `${title} +${taskIds.length - 1}` : title
    return t('notifications.longTimerBody', { task, hours }, hours)
  }

  async function send(hours: number, taskIds: readonly string[]): Promise<void> {
    const { isPermissionGranted, requestPermission, sendNotification } =
      await import('@tauri-apps/plugin-notification')
    const allowed = (await isPermissionGranted()) || (await requestPermission()) === 'granted'
    if (!allowed) {
      log.warn('Windows does not allow the app to show messages')
      return
    }
    const body = await messageText(hours, taskIds)
    sendNotification({ title: t('notifications.longTimerTitle'), body })
  }

  function check(): void {
    if (!settings.isLoaded || !settings.longTimerNoticeEnabled) return
    const hours = settings.longTimerNoticeHours
    if (!isLongTimerHours(hours)) return
    const due = timersDueForNotice(timer.runningEntries, clockNow(), hours, notified)
    if (due.length === 0) return
    // Marked before sending: a failed message is logged, not retried every minute.
    const runningIds = new Set(timer.runningEntries.map((entry) => entry.id))
    for (const id of notified) if (!runningIds.has(id)) notified.delete(id)
    for (const entry of due) notified.add(entry.id)
    writeNotifiedTimers(notified)
    send(
      hours,
      due.map((entry) => entry.taskId),
    ).catch((e: unknown) => log.error('could not show the long timer message', e))
  }

  const interval = setInterval(check, CHECK_INTERVAL_MS)
  // At launch, when a timer starts, and when the setting changes, without
  // waiting for the next check.
  const stopWatching = watch(
    [
      () => settings.isLoaded,
      () => settings.longTimerNoticeEnabled,
      () => settings.longTimerNoticeHours,
      () => timer.runningEntries,
    ],
    check,
    { immediate: true },
  )
  onUnmounted(() => {
    clearInterval(interval)
    stopWatching()
  })
}
