import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTauri } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useTimerControls } from '@/composables/useTimerControls'
import { APP_NAME } from '@/config/app'

/**
 * The desktop window's taskbar presence: the thumbnail's play/stop button and
 * the window title (the thumbnail caption on hover, and Alt+Tab). Does nothing
 * in a browser. `listenForToggle` runs once at launch.
 */
export function useDesktopTaskbar() {
  const timer = useTimerStore()
  const tasks = useTasksStore()
  const timerControls = useTimerControls()
  const { t } = useI18n()

  // Reflect running state on the taskbar thumbnail play/stop button.
  watch(
    () => timer.runningEntries.length > 0,
    async (running) => {
      if (!isTauri()) return
      const { invoke } = await import('@tauri-apps/api/core')
      invoke('thumbbar_update', { running }).catch(() => {})
    },
    { immediate: true },
  )

  // Show the running task in the window title.
  const runningTaskTitle = computed(() => {
    const p = timer.primaryEntry
    if (!p) return null
    const title = tasks.lookup.get(p.taskId)?.title ?? t('common.unnamedTask')
    const extra = timer.runningEntries.length - 1
    return extra > 0 ? `${title} +${extra}` : title
  })
  watch(
    runningTaskTitle,
    async (title) => {
      if (!isTauri()) return
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      getCurrentWindow()
        .setTitle(title ? `● ${title} — ${APP_NAME}` : APP_NAME)
        .catch(() => {})
    },
    { immediate: true },
  )

  /** The thumbnail button's click toggles the timer. */
  async function listenForToggle(): Promise<void> {
    if (!isTauri()) return
    const { listen } = await import('@tauri-apps/api/event')
    await listen('thumbbar-toggle', async () => {
      await timerControls.toggle() // already reloads entries/tasks
    })
  }

  return { listenForToggle }
}
