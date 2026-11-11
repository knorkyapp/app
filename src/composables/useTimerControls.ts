import { computed } from 'vue'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useEntriesStore } from '@/stores/entries'
import { useUiStore } from '@/stores/ui'
import { useOfferedTask } from '@/composables/useOfferedTask'
import { todayRange } from '@/utils/datetime'

/**
 * The timer actions shared by the NowPlaying widget and the `timer.toggle`
 * command, including the reload that follows every change. One implementation
 * means the button and the shortcut can never diverge.
 */
export function useTimerControls() {
  const timer = useTimerStore()
  const tasks = useTasksStore()
  const entries = useEntriesStore()
  const ui = useUiStore()

  // The timers are one shared set across devices (see `stopAll` in the timer
  // store): one started on the desktop runs here too, and Pause here ends it.
  const anyRunning = computed(() => timer.runningEntries.length > 0)

  const offered = useOfferedTask()
  const notDone = (id: string) => (offered(id) ? id : null)

  /**
   * May Play open a new entry for this task?
   *
   * Not done, and not already open *anywhere*: a second entry for a task that
   * is already being tracked, here or on another device, credits the same work
   * twice. This is the rule both doors into "start" have to obey — the resume
   * set and the single-task fallback below — because filtering only one of
   * them leaves the other open.
   */
  const startable = (id: string) => notDone(id) !== null && !timer.isTaskRunning(id)

  /** the last running set, minus tasks that are done or already running */
  const resumeIds = computed(() => timer.lastRunningTaskIds.filter(startable))

  /**
   * The task Play would open a new entry for: the most recent thing that could
   * legitimately start. Never a task already open anywhere.
   *
   * Declared before `displayId` because the display follows it, not the reverse.
   */
  const startId = computed(() => {
    for (const id of timer.lastRunningTaskIds) if (startable(id)) return id
    if (timer.lastTaskId && startable(timer.lastTaskId)) return timer.lastTaskId
    const byRecent = [...tasks.lastWorked.entries()].sort((a, b) => b[1].localeCompare(a[1]))
    for (const [id] of byRecent) if (startable(id)) return id
    return null
  })

  /**
   * The most recently worked task that could start now: not done, not running.
   * What "back to the previous task" starts.
   */
  const previousId = computed(() => {
    const byRecent = [...tasks.lastWorked.entries()].sort((a, b) => b[1].localeCompare(a[1]))
    for (const [id] of byRecent) if (startable(id)) return id
    return null
  })

  // The task shown in the widget: what Pause would stop — the oldest running
  // timer on any device, matching the +N badge's "first task plus the rest of
  // the group" — else what Play would start.
  const displayId = computed(() => {
    const running = timer.runningEntries.find((e) => notDone(e.taskId))
    if (running) return running.taskId
    // last resort (e.g. everything worked recently is done): null shows nothing
    // rather than a task Play would refuse to start
    return startId.value
  })

  // the running timers beside the one the pill shows: all of them when the
  // pill fell back to a task that is not running (every running one is done
  // or unknown here), or a running timer would have nothing on screen
  const extraCount = computed(() => {
    if (ui.resuming) return ui.resumingExtra
    return anyRunning.value
      ? timer.runningEntries.filter((e) => e.taskId !== displayId.value).length
      : Math.max(0, resumeIds.value.length - 1)
  })

  /** reload everything a timer change invalidates */
  async function refresh(): Promise<void> {
    await Promise.all([entries.load(todayRange()), tasks.loadTotals(), tasks.loadAll()])
  }

  async function toggle(): Promise<void> {
    if (anyRunning.value) {
      await timer.stopAll()
    } else if (resumeIds.value.length) {
      const ids = resumeIds.value
      ui.resumingExtra = Math.max(0, ids.length - 1)
      ui.resuming = true
      try {
        await timer.resumeTasks(ids)
      } finally {
        ui.resuming = false
      }
    } else if (startId.value) {
      await timer.start(startId.value, '')
    } else {
      return // nothing to start
    }
    await refresh()
  }

  async function startPrevious(): Promise<void> {
    const id = previousId.value
    if (!id) return
    await timer.start(id, '')
    await refresh()
  }

  async function stopAll(): Promise<void> {
    await timer.stopAll()
    await refresh()
  }

  return {
    anyRunning,
    resumeIds,
    extraCount,
    displayId,
    startId,
    previousId,
    startPrevious,
    toggle,
    stopAll,
    refresh,
  }
}
