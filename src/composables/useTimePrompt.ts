import { ref, watch } from 'vue'
import { ownedByThisDevice, useTimerStore } from '@/stores/timer'
import { useSettingsStore } from '@/stores/settings'
import { useTasksStore } from '@/stores/tasks'
import { useBreaksStore } from '@/stores/breaks'
import { useToastsStore } from '@/stores/toasts'
import { i18n } from '@/i18n'
import { useIdleWatcher, type IdleReturn } from '@/composables/useIdleWatcher'
import { awayEndMs, continuesAway, mergeAway, shouldPrompt } from '@/composables/idle'
import {
  clearPendingGap,
  gapAtLaunch,
  readHeartbeat,
  readPendingGap,
  writePendingGap,
} from '@/composables/timerHeartbeat'
import { clockNow, clockNowIso } from '@/utils/clock'

/**
 * A pending "what did you do while you were away?" prompt — either the user
 * went idle (desktop idle watcher) or the app was closed while a timer kept
 * running. `returnedIso` is when the user came back; `entryIds` are the
 * timers on this device the answer applies to, `taskTitles` their tasks.
 */
export type TimePrompt = IdleReturn & {
  reason: 'idle' | 'closed'
  returnedIso: string
  /** The part of the away time no timer holds: none when idle, all of a closed gap. */
  uncreditedMs: number
  entryIds: string[]
  taskTitles: string[]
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
  // The previous session's last beat, and a question it put and never got
  // answered: where the gap to ask about starts, see `gapAtLaunch`.
  const bootHeartbeat = readHeartbeat()
  const bootPending = readPendingGap()

  function build(e: IdleReturn, reason: 'idle' | 'closed', uncreditedMs: number): TimePrompt {
    const mine = timer.runningEntries.filter(ownedByThisDevice)
    writePendingGap({ idleStartIso: e.idleStartIso, uncreditedMs }) // the question outlives a reload
    return {
      ...e,
      reason,
      returnedIso: clockNowIso(),
      uncreditedMs,
      entryIds: mine.map((r) => r.id),
      taskTitles: mine.map((r) => tasks.lookup.get(r.taskId)?.title ?? ''),
    }
  }

  // Its timers stopped while it was open (paused on another device while the
  // user was away, which this one only heard of after it asked): with nothing
  // left to answer for, the question goes too.
  watch(
    () => timer.runningEntries.map((e) => e.id),
    (running) => {
      const p = prompt.value
      if (p && !p.entryIds.some((id) => running.includes(id))) {
        prompt.value = null
        clearPendingGap()
      }
    },
  )

  /**
   * At launch, once the timers are loaded: was a timer here running while the
   * app was closed? Not after an update's restart (`afterUpdate`): the app was
   * only gone while it installed. A question put before it and never answered
   * is still asked, as after any reload.
   */
  function checkClosedGap(opts: { afterUpdate?: boolean } = {}): void {
    if (!timer.runningEntries.some(ownedByThisDevice)) {
      clearPendingGap() // nothing left to ask about
      return
    }
    if (opts.afterUpdate && !bootPending) return
    const gap = gapAtLaunch(bootPending, bootHeartbeat, clockNow())
    if (gap) {
      prompt.value = build(
        { idleStartIso: gap.lastSeenIso, awaySeconds: gap.awaySeconds },
        'closed',
        gap.uncreditedMs,
      )
    }
  }

  // An absence too short to ask about, kept for the next report: a stray
  // input splits one absence in two, and the first part alone may be short.
  let short: { away: IdleReturn; endMs: number } | null = null

  useIdleWatcher((e) => {
    const before = short
    short = null
    if (!timer.runningEntries.some(ownedByThisDevice)) return
    // An unanswered idle prompt absorbs the new episode instead of being
    // replaced, so away time cannot go missing while the window sits in the
    // tray. A pending app-closed prompt is left alone: its offline gap was
    // never credited, so the two cannot share one keep/discard decision.
    const pending = prompt.value
    if (pending && pending.reason !== 'idle') return
    const earlier = pending ?? (before && continuesAway(before.endMs, e) ? before.away : null)
    const away = earlier ? mergeAway(earlier, e) : e
    if (!shouldPrompt(away.awaySeconds, settings.idleThresholdMinutes)) {
      short = { away, endMs: awayEndMs(e) }
      return
    }
    prompt.value = build(away, 'idle', 0)
  })

  /**
   * Carries out an answer, then closes the prompt whatever happened: a dialog
   * that stays after a click reads as a dead button. A failure is told instead.
   */
  async function settle(apply: (p: TimePrompt) => Promise<void>): Promise<void> {
    const p = prompt.value
    if (!p) return
    try {
      await apply(p)
    } catch (e) {
      const error = (e as Error).message
      useToastsStore().show({ message: i18n.global.t('idle.answerFailed', { error }) })
    } finally {
      prompt.value = null
      clearPendingGap()
    }
  }

  /**
   * "I worked": the away time counts. An idle timer ran through it already;
   * the part no timer holds (a closed app never saw it) is credited now.
   */
  function worked(): Promise<void> {
    return settle(async (p) => {
      if (p.uncreditedMs > 0) await timer.creditAway(p.uncreditedMs)
    })
  }

  /** "I did not work": the timers end when the user left, and stay stopped. */
  function notWorking(): Promise<void> {
    return settle(async (p) => {
      await timer.stopAllAt(p.idleStartIso, awayCredited(p))
    })
  }

  // How much away time the timers hold: the idle period ran on them, an
  // app-closed gap never did, and of a question asked again after a reload,
  // the time the app ran while it was open.
  function awayCredited(p: TimePrompt): number {
    return Math.max(0, p.awaySeconds * 1000 - p.uncreditedMs)
  }

  /**
   * "I was away": the away time is dropped from the task and the timers run
   * on from now. With breaks switched on it is also saved as a break: not
   * work, but not nothing either. The break runs up to the moment the timers
   * start again, so no time falls between the two.
   */
  function wasAway(): Promise<void> {
    return settle(async (p) => {
      const endIso = clockNowIso()
      await timer.discardIdleAndResumeAll(p.idleStartIso, awayCredited(p))
      if (!settings.breaksEnabled) return
      try {
        await useBreaksStore().record(p.idleStartIso, endIso)
      } catch (e) {
        const error = (e as Error).message
        useToastsStore().show({ message: i18n.global.t('idle.breakFailed', { error }) })
      }
    })
  }

  return { prompt, checkClosedGap, worked, wasAway, notWorking }
}
