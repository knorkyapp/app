import { computed } from 'vue'
import { ownedByThisDevice, useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useEntriesStore } from '@/stores/entries'
import { useUiStore } from '@/stores/ui'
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

  const anyRunning = computed(() => timer.runningEntries.length > 0)
  // What toggle() acts on. stopAll() never stops another device's entries
  // (see the timer store), so deciding "stop vs. start" from anyRunning, which
  // also counts a foreign entry, would make Play call stopAll(), get a no-op
  // and never reach "start": the button would do nothing while a timer ran
  // elsewhere. Keying the decision off ownership means Play always does
  // something here, regardless of what is running on another device.
  const anyOwnedRunning = computed(() => timer.runningEntries.some((e) => ownedByThisDevice(e)))

  const notDone = (id: string) => {
    const t = tasks.lookup.get(id)
    return !!t && !t.done ? id : null
  }

  /**
   * May Play open a new entry for this task?
   *
   * Not done, and not already open *anywhere*. Owner-blind on purpose: a second
   * entry for a task that is already being tracked on another machine credits
   * the same work twice, and `stopAll` spares other devices so nothing closes the first
   * one. This is the rule both doors into "start" have to obey — the resume set
   * and the single-task fallback below — because filtering only one of them
   * leaves the other open.
   */
  const startable = (id: string) => notDone(id) !== null && !timer.isTaskRunning(id)

  /** the last running set, minus tasks that are done or already running */
  const resumeIds = computed(() => timer.lastRunningTaskIds.filter(startable))

  /**
   * The task Play would open a new entry for: the most recent thing this device
   * could legitimately start. Never a task already open anywhere: that would
   * add a second entry for one task, billed twice and with nothing to close the
   * first, since `stopAll` spares other devices.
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

  // The task shown in the widget. It has to be the task the transport acts on,
  // or the widget lies: showing a timer running on another device beside a Play
  // glyph would mean one click opens an entry for a *different* task, leaves the
  // title where it was, and turns the button into a Pause for something unnamed. So
  // the display follows the action — pause target first, else start target — and
  // only names a foreign timer when there is nothing to start, where the button
  // is disabled and the name is information rather than a contradiction.
  const displayId = computed(() => {
    // what Pause would stop: this device's own running timer (the oldest of them,
    // matching the +N badge's "first task plus the rest of the group")
    const own = timer.runningEntries.find((e) => ownedByThisDevice(e) && notDone(e.taskId))
    if (own) return own.taskId
    // what Play would start — the same task, by construction
    if (startId.value) return startId.value
    // nothing startable: keep every running timer visible, including a foreign
    // one, so the user can still see what is being tracked elsewhere
    const running = timer.runningEntries.find((e) => notDone(e.taskId))
    if (running) return running.taskId
    // last resort (e.g. everything worked recently is done): show nothing rather
    // than a task Play would refuse to start
    return null
  })

  const extraCount = computed(() => {
    if (ui.resuming) return ui.resumingExtra
    return anyRunning.value
      ? Math.max(0, timer.runningEntries.length - 1)
      : Math.max(0, resumeIds.value.length - 1)
  })

  /** reload everything a timer change invalidates */
  async function refresh(): Promise<void> {
    await Promise.all([entries.load(todayRange()), tasks.loadTotals(), tasks.loadAll()])
  }

  async function toggle(): Promise<void> {
    if (anyOwnedRunning.value) {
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

  async function stopAll(): Promise<void> {
    await timer.stopAll()
    await refresh()
  }

  return {
    anyRunning,
    anyOwnedRunning,
    resumeIds,
    extraCount,
    displayId,
    startId,
    toggle,
    stopAll,
    refresh,
  }
}
