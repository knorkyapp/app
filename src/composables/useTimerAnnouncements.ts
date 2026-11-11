import { onScopeDispose, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { announce } from '@/a11y/announcer'
import { useTimerStore } from '@/stores/timer'
import { useBreaksStore } from '@/stores/breaks'
import { useTasksStore } from '@/stores/tasks'

/**
 * How long the running set must stay put before it is announced (ms). A switch
 * stops the old timer before the new one starts, and a break stops the timers
 * before it starts: each passes through "nothing runs" on the way. Waiting for
 * the set to settle says "Switched to B" rather than "Timer stopped" and then
 * "Timer started: B".
 */
export const SETTLE_MS = 400

interface RunningState {
  taskIds: string[]
  breakId: string | null
}

/**
 * Tell screen readers when the running timers or the break change, here or
 * on another device (the timers are one shared set). Nothing is said for what
 * was already running when the app opened: the first state read is the one
 * later changes are measured against.
 *
 * - nothing → A: "Timer started: A"
 * - A → B, or any change that both adds and removes: "Switched to B"
 * - A → A + B: "Also tracking B" (several added at once: one message)
 * - fewer timers, whether some still run or none: "Timer stopped"
 * - a break starts / ends: "Break started" / "Break ended". The timers a
 *   break stops are not announced on top of it.
 */
export function useTimerAnnouncements(): void {
  const timer = useTimerStore()
  const breaks = useBreaksStore()
  const tasks = useTasksStore()
  const { t, locale } = useI18n()

  /** What the user was last told, or found at load; null until both stores are read. */
  let said: RunningState | null = null
  let settle: ReturnType<typeof setTimeout> | undefined

  function current(): RunningState {
    return {
      taskIds: [...new Set(timer.runningEntries.map((e) => e.taskId))],
      breakId: breaks.running?.id ?? null,
    }
  }

  function titles(ids: string[]): string {
    const names = ids.map((id) => tasks.lookup.get(id)?.title.trim() || t('a11y.unnamedTask'))
    return new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names)
  }

  function describe(prev: RunningState, next: RunningState): string {
    const parts: string[] = []
    const breakStarted = !prev.breakId && !!next.breakId
    if (breakStarted) parts.push(t('a11y.breakStarted'))
    if (prev.breakId && !next.breakId) parts.push(t('a11y.breakEnded'))
    const added = next.taskIds.filter((id) => !prev.taskIds.includes(id))
    const removed = prev.taskIds.filter((id) => !next.taskIds.includes(id))
    if (added.length) {
      const key =
        prev.taskIds.length === 0
          ? 'a11y.timerStarted'
          : removed.length
            ? 'a11y.timerSwitched'
            : 'a11y.timerAdded'
      parts.push(t(key, { title: titles(added) }))
    } else if (removed.length && !breakStarted) {
      parts.push(t('a11y.timersStopped'))
    }
    return parts.join('. ')
  }

  function flush() {
    settle = undefined
    if (!said) return
    const next = current()
    const message = describe(said, next)
    said = next
    if (message) announce(message)
  }

  watch(
    // a string, so a beat that re-reads the same set is no change
    () => (timer.loaded && breaks.loaded ? JSON.stringify(current()) : null),
    (state) => {
      if (state === null) return
      if (!said) {
        said = current()
        return
      }
      clearTimeout(settle)
      settle = setTimeout(flush, SETTLE_MS)
    },
    { immediate: true },
  )
  onScopeDispose(() => clearTimeout(settle))
}
