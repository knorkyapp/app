import { watch } from 'vue'
import { isTauri } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTimerControls } from '@/composables/useTimerControls'
import { useRunningTaskTitle } from '@/composables/useRunningTaskTitle'
import { APP_NAME } from '@/config/app'
import { runningTitle } from '@/composables/useTabIndicator'

/**
 * The desktop window's taskbar presence: the thumbnail's play/stop button and
 * the window title (the thumbnail caption on hover, and Alt+Tab). Does nothing
 * in a browser. `listenForToggle` runs once at launch.
 */
export function useDesktopTaskbar() {
  const timer = useTimerStore()
  const timerControls = useTimerControls()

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
  const runningTaskTitle = useRunningTaskTitle()
  watch(
    runningTaskTitle,
    async (title) => {
      if (!isTauri()) return
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      getCurrentWindow()
        .setTitle(runningTitle(APP_NAME, title))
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
