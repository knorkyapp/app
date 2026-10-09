import { ref } from 'vue'
import { ownedByThisDevice, useTimerStore } from '@/stores/timer'
import { useSettingsStore } from '@/stores/settings'
import { useTasksStore } from '@/stores/tasks'
import { useBreaksStore } from '@/stores/breaks'
import { useToastsStore } from '@/stores/toasts'
import { i18n } from '@/i18n'
import { useIdleWatcher, type IdleReturn } from '@/composables/useIdleWatcher'
import { mergeAway, shouldPrompt } from '@/composables/idle'
import { detectClosedGap, readHeartbeat } from '@/composables/timerHeartbeat'

/**
 * A pending "what to do with this time?" prompt — either the user went idle
 * (desktop idle watcher) or the app was closed while a timer kept running.
 * keepMs/discardMs are the resulting tracked time on the running task(s) for
 * each choice, snapshotted when the prompt opens (Keep = away included,
 * Discard = rolled back to when the user stepped away).
 */
export type TimePrompt = IdleReturn & {
  reason: 'idle' | 'closed'
  keepMs: number
  discardMs: number
}

/**
 * The idle and app-closed prompts. Both reconcile only this machine's own
 * timers: a timer on another device kept running and kept being banked by
 * its owner, so there is no gap in it to reconcile.
 *
 * Call it before the timer heartbeat starts: it reads the previous session's
 * last heartbeat when it is created, before the new one overwrites it.
 */
export function useTimePrompt() {
  const timer = useTimerStore()
  const tasks = useTasksStore()
  const settings = useSettingsStore()
  const prompt = ref<TimePrompt | null>(null)
  const bootHeartbeat = readHeartbeat()

  // Tracked time on the running set as of `ts` — mirrors the top-bar pill: the
  // combined session for a parallel group, else today's total on the shown task.
  function creditedAt(ts: number): number {
    const entries = timer.runningEntries
    if (entries.length === 0) return 0
    if (entries.length >= 2) return timer.totalLiveCreditedMs(ts)
    const p = entries[0]
    const todayMs = (tasks.todayTotals.get(p.taskId) ?? 0) * 1000
    return todayMs + timer.liveCreditedFor(p.id, ts)
  }

  function build(e: IdleReturn, reason: 'idle' | 'closed'): TimePrompt {
    const keepMs = creditedAt(Date.now())
    // Idle: the timer ran (and banked) through the away period, so discarding
    // rolls the total back by exactly that away time. Closed: banking stops
    // when the process dies, so the offline gap was never credited and neither
    // choice moves the total — Discard only corrects the entry's end time.
    // (Asking creditedAt for the gap's start would be pointless:
    // liveCreditedMs floors elapsed at zero, so any past instant returns
    // today's value anyway.)
    const discardMs = reason === 'idle' ? Math.max(0, keepMs - e.awaySeconds * 1000) : keepMs
    return { ...e, reason, keepMs, discardMs }
  }

  /** At launch, once the timers are loaded: was a timer here running while the app was closed? */
  function checkClosedGap(): void {
    if (!timer.runningEntries.some(ownedByThisDevice)) return
    const gap = detectClosedGap(bootHeartbeat, Date.now())
    if (gap) {
      prompt.value = build(
        { idleStartIso: gap.lastSeenIso, awaySeconds: gap.awaySeconds },
        'closed',
      )
    }
  }

  useIdleWatcher((e) => {
    if (!timer.runningEntries.some(ownedByThisDevice)) return
    // An unanswered idle prompt absorbs the new episode instead of being
    // replaced, so away time cannot go missing while the window sits in the
    // tray. A pending app-closed prompt is left alone: its offline gap was
    // never credited, so the two cannot share one keep/discard decision.
    const pending = prompt.value
    if (pending && pending.reason !== 'idle') return
    const away = pending ? mergeAway(pending, e) : e
    if (!shouldPrompt(away.awaySeconds, settings.idleThresholdMinutes)) return
    prompt.value = build(away, 'idle')
  })

  function keep(): void {
    prompt.value = null
  }

  async function discard(): Promise<void> {
    const p = prompt.value
    // How much away time to drop: the credited idle period for the idle case,
    // none for the app-closed case (that offline gap was never credited).
    if (p)
      await timer.discardIdleAndResumeAll(
        p.idleStartIso,
        p.reason === 'idle' ? p.awaySeconds * 1000 : 0,
      )
    prompt.value = null
  }

  /**
   * Discard the away time from the task, then save it as a break: it was not
   * work, but it was not nothing either. The break runs up to the moment the
   * timers start again, so no time falls between the two.
   */
  async function countAsBreak(): Promise<void> {
    const p = prompt.value
    if (!p) return
    const endIso = new Date().toISOString()
    await discard()
    try {
      await useBreaksStore().record(p.idleStartIso, endIso)
    } catch (e) {
      const error = (e as Error).message
      useToastsStore().show({ message: i18n.global.t('idle.breakFailed', { error }) })
    }
  }

  return { prompt, checkClosedGap, keep, discard, countAsBreak }
}
