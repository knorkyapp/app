import { defineStore } from 'pinia'
import { usePlanStore } from '@/stores/plan'
import { createCoalescingQueue } from './coalescingQueue'
import { computed, onScopeDispose, ref } from 'vue'
import { getRepository } from '@/storage'
import type { TimeEntry } from '@/domain/types'
import { liveCreditedMs, speedFor, type RunningSegment } from '@/utils/parallelTiming'
import { useTasksStore } from './tasks'
import { useBreaksStore } from './breaks'
import { useDeviceStore } from './device'
import { tracksTime } from '@/domain/taskTypes'
import { i18n } from '@/i18n'
import { TaskHoldsNoTimeError } from '@/storage/taskTypeErrors'
import { settingKey } from '@/config/app'
import { OWNER_SILENCE_MS } from '@/storage/sql/entries'
import { clockNow, onClockOffsetChange } from '@/utils/clock'
import { playSoundEffect } from '@/sound/soundEffects'
import { telemetry } from '@/telemetry/telemetry'
import { createLogger } from '@/utils/log'

const log = createLogger('rebalance')

const LAST_KEY = settingKey('lastTaskId')
const LAST_SET_KEY = settingKey('lastRunningTaskIds')

/** This device's id, loaded first (see `requireId`). Every path that starts
 *  a running entry or banks one goes through this, so `device.id` is never
 *  read while still `null` because load() simply hadn't been awaited yet. */
function thisDeviceId(): Promise<string> {
  return useDeviceStore().requireId()
}

/**
 * Is this device the one that may write `e`'s duration?
 *
 * A NULL owner is deliberately NOT "mine": anything predating entry ownership
 * has one, and treating it as mine would let every device bank it. It is
 * "unclaimed", and the claim path turns it into a real owner first.
 *
 * Reads the device store directly (rather than taking a `deviceId` parameter)
 * so every caller — inside this store, in a composable, in a component —
 * compares ownership the same single way. Two definitions of "mine" scattered
 * across the codebase is how they drift apart; one exported function is how
 * they can't.
 */
export function ownedByThisDevice(e: TimeEntry): boolean {
  const device = useDeviceStore()
  return device.id !== null && e.ownerDeviceId === device.id
}

/**
 * Is `e` claimed by another device? Shown and stoppable here like any other
 * timer, but only its owner writes its duration. An unclaimed entry (no owner
 * yet) is not elsewhere: nobody has claimed it. One definition, as for
 * `ownedByThisDevice`, for every screen that marks it.
 */
export function runsElsewhere(e: TimeEntry): boolean {
  return e.ownerDeviceId !== null && !ownedByThisDevice(e)
}

function isStale(heartbeatAt: string | null, now: number): boolean {
  // No heartbeat at all means nothing has ever banked it, so it is free.
  if (!heartbeatAt) return true
  return now - Date.parse(heartbeatAt) >= OWNER_SILENCE_MS
}

/** True when `err` is `setEntryDuration`'s owner-conflict refusal — the one
 *  `rebalance` expects and must stay silent about, because losing ownership
 *  mid-beat (another device claimed the entry between this device's read and
 *  its write) is normal. Matched by the wording every adapter uses for it (see
 *  `setEntryDuration` in storage/sql/entries.ts and its mirror in memoryAdapter.ts), not
 *  merely "any error", so a genuine failure (a full disk, a lost connection)
 *  is never mistaken for it and swallowed along with it. */
function isOwnerRefusal(err: unknown): boolean {
  return err instanceof Error && /only its owner banks its duration/.test(err.message)
}

/** True when `err` is one of `claimRunningEntry`'s expected refusals: the owner
 *  is still beating (or another device claimed it first), or the entry ended
 *  meanwhile. Matched by the adapters' wording, as `isOwnerRefusal` is. */
function isClaimRefusal(err: unknown): boolean {
  return (
    err instanceof Error && /still being tracked on another device|is not running/.test(err.message)
  )
}

/**
 * The segment to show for `e`.
 *
 * An owned entry accrues locally from `now`: this device is the authority on
 * it and has sub-beat time the database has not seen yet.
 *
 * An entry owned elsewhere is the opposite — it is re-derived, never
 * accumulated. `bankedMs` is what the owner last wrote and `segmentStartMs` is
 * when the owner wrote it, so the displayed value is exactly
 * `duration_ms + (now - heartbeat_at) x speed`. Accumulating it locally instead
 * would run it off this device's clock while the stored value ran off the
 * owner's, and nothing would ever pull the two back together.
 *
 * `heartbeatAt` falls back to `startTime` for an entry that has never banked:
 * its `durationMs` is then 0, and counting from when it started is right.
 */
function segmentFor(e: TimeEntry, now: number, speed: number): RunningSegment {
  if (ownedByThisDevice(e)) {
    return { bankedMs: e.durationMs, segmentStartMs: now, speed }
  }
  const stamped = Date.parse(e.heartbeatAt ?? e.startTime)
  return {
    bankedMs: e.durationMs,
    // A heartbeat ahead of this clock means the owner's clock is fast. Counting
    // from it would clamp elapsed to zero and freeze the display until this
    // clock caught up; counting from now keeps it moving and is off by at most
    // the skew, which the next beat's re-derivation corrects.
    segmentStartMs: Number.isNaN(stamped) ? now : Math.min(stamped, now),
    speed,
  }
}

function loadLastSet(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_SET_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** The text shown for a failed timer action; a refused to-do gets a translated one. */
function describeError(e: unknown): string {
  if (e instanceof TaskHoldsNoTimeError) return i18n.global.t('errors.taskHoldsNoTime')
  return (e as Error).message
}

export const useTimerStore = defineStore('timer', () => {
  const runningEntries = ref<TimeEntry[]>([])
  const error = ref<string | null>(null)
  const lastTaskId = ref<string | null>(localStorage.getItem(LAST_KEY))
  // the set of tasks that were running when the timer was last stopped, so a
  // single Play resumes the whole parallel group
  const lastRunningTaskIds = ref<string[]>(loadLastSet())

  // in-memory bookkeeping per running entry id (not reactive — read via getters)
  const segments = new Map<string, RunningSegment>()

  // When the app's clock is corrected (src/utils/clock.ts), `clockNow()` jumps
  // by `deltaMs`. This device's own segments started on the old clock: moving
  // them by the same amount keeps the jump out of the credited time. Another
  // device's segments are re-derived from its owner's beat, which is already
  // on the corrected clock.
  onScopeDispose(
    onClockOffsetChange((deltaMs) => {
      for (const e of runningEntries.value) {
        const seg = segments.get(e.id)
        if (!seg || !ownedByThisDevice(e)) continue
        segments.set(e.id, { ...seg, segmentStartMs: seg.segmentStartMs + deltaMs })
      }
    }),
  )

  /**
   * True once `init()` has completed at least one full pass. `discover()`
   * re-reads the running set for another device's changes, but immediately
   * after mount an empty set is indistinguishable from "haven't loaded yet". `useRemoteTimerDiscovery`
   * fires its first beat synchronously during setup, before the component's
   * `onMounted` has awaited `init()`, so a device that left its OWN timer
   * running last session would otherwise see `runningEntries` still empty and
   * call `discover()` concurrently with `init()` — two unordered reads of the
   * running set racing to publish over each other. `localRevision` guards the
   * publish itself, but nothing needs to race it in the first place: discovery
   * has nothing useful to do before this device knows what it already owns.
   */
  let initialized = false
  /**
   * `initialized`, for watchers: until it is true the running set says
   * nothing (empty may only mean "not read yet"), so a change seen before it
   * is no change of state (`useTimerAnnouncements`).
   */
  const loaded = ref(false)

  /**
   * Bumped whenever this device is about to change, or has just changed, its own
   * running set. A beat reads the global running entries across several awaits;
   * a local start or stop landing inside that window leaves the beat holding a
   * snapshot that predates it, and publishing that snapshot resurrects the entry
   * the switch just stopped — the stale row still says `endTime: null`, so the
   * banking skip below cannot catch it — and rewrites its banked duration from a
   * stale `duration_ms`, through `set_entry_duration`'s "a finished entry may be
   * corrected by anyone" carve-out, destroying worked seconds.
   *
   * A counter rather than re-reading after the awaits (the re-read is itself an
   * await, so that only moves the race) or an in-flight boolean (which every
   * throw path would have to remember to clear): comparing one number before and
   * after the read makes "older than the newest local mutation" decidable, and
   * the comparison cannot be skipped by an early return or an exception.
   */
  let localRevision = 0
  function markLocalMutation() {
    localRevision++
  }

  const primaryEntry = computed<TimeEntry | null>(() => runningEntries.value[0] ?? null)
  const startMs = computed<number | null>(() =>
    primaryEntry.value ? Date.parse(primaryEntry.value.startTime) : null,
  )

  function rememberTask(id: string | null) {
    lastTaskId.value = id
    if (id) localStorage.setItem(LAST_KEY, id)
    else localStorage.removeItem(LAST_KEY)
  }

  function rememberRunningSet(ids: string[]) {
    lastRunningTaskIds.value = ids
    if (ids.length) localStorage.setItem(LAST_SET_KEY, JSON.stringify(ids))
    else localStorage.removeItem(LAST_SET_KEY)
  }

  function isTaskRunning(taskId: string): boolean {
    return runningEntries.value.some((e) => e.taskId === taskId)
  }

  function liveCreditedFor(id: string, now: number): number {
    // Already in the finished totals (a reload saw it stopped before this list
    // dropped it): adding the live share too would count it twice.
    if (useTasksStore().countedEntryIds.has(id)) return 0
    const seg = segments.get(id)
    return seg ? liveCreditedMs(seg, now) : 0
  }

  function totalLiveCreditedMs(now: number): number {
    let sum = 0
    for (const e of runningEntries.value) sum += liveCreditedFor(e.id, now)
    return sum
  }

  /**
   * True while a restore replaces all data (`freezeWrites`). Nothing banks
   * then: a beat landing after the restore's commit would write today's live
   * time into a restored, finished entry.
   */
  let frozen = false

  /** Bank every running timer up to `now` and restart its segment at the current speed. */
  async function rebalance(now: number, persist = true) {
    if (frozen) return
    const repo = await getRepository()
    const device = useDeviceStore()
    // Before this resolves `device.id` is null, and this device would treat its
    // own timers as foreign and quietly stop banking them.
    await device.load()

    // One read per beat, unconditionally, not only when this device already
    // knows about a foreign entry: a machine owning everything it can see has
    // no other way to learn that another machine started a timer. Without it,
    // it would compute the parallel-tracking split from a stale local list and
    // bank at full rate while the other device banks at half, turning 60
    // seconds of wall clock into 90 seconds of credited time. Invoices are
    // written from that column.
    //
    // A non-owned segment is also re-derived from the owner's latest beat
    // rather than advanced locally, which is what keeps the two displays within
    // one beat of each other instead of drifting apart all afternoon. And it
    // refreshes ownerDeviceId, so a device that lost a handover notices here.
    try {
      const revBeforeRead = localRevision
      const fresh = await repo.getRunningEntries()
      // Nothing below this line may act on a set older than this device's own
      // knowledge of its own timers. A local start or stop that landed while the
      // read was in flight makes `fresh` stale, and publishing it would undo the
      // mutation and re-bank the entry it had just stopped. Banking the local set
      // instead is no safer: that set is precisely the one this beat failed to
      // refresh, so it can still hold an entry another device finished — the
      // stale copy says `endTime: null`, so the skip further down cannot catch
      // it — and rewrite its duration through `set_entry_duration`'s
      // finished-entry carve-out. A whole beat is therefore the unit that is
      // skipped, not just the publish. It costs one beat of news about the other
      // devices; the next beat reads and banks from scratch, because the decision
      // leaves nothing behind.
      if (revBeforeRead !== localRevision) return
      const byId = new Map(runningEntries.value.map((e) => [e.id, e]))
      // Reconcile the *set*, not just each row's fields. Ids that appeared enter
      // the list; ids that vanished — stopped, deleted or soft-deleted elsewhere
      // — leave it. Removal is what stops a beat from rewriting an entry another
      // device already finished: the local copy still names this device as
      // owner, and `set_entry_duration`'s "a finished entry has no owner and may
      // be corrected by anyone" carve-out would accept the write, turning a
      // 10-second entry into a 20-minute one. Existing objects are refreshed in place
      // rather than replaced so Vue reactivity and the `segments` keys stay
      // stable, and the array keeps `getRunningEntries`' oldest-first order —
      // `primaryEntry` is `[0]`, and a reordering would flip it between beats.
      runningEntries.value = fresh.map((r) => {
        const existing = byId.get(r.id)
        if (!existing) return r
        Object.assign(existing, r)
        return existing
      })
      // Deleted, not merely orphaned: a left-behind segment leaks the map and
      // stays reachable by id from a component holding a stale one, which would
      // keep showing a climbing clock for an entry that has already finished.
      for (const id of byId.keys()) {
        if (!fresh.some((r) => r.id === id)) segments.delete(id)
      }
      // The resume set follows the shared set: a group started on another
      // device is what a Play here brings back after a pause anywhere.
      const ids = runningEntries.value.map((e) => e.taskId)
      if (ids.length && ids.join() !== lastRunningTaskIds.value.join()) {
        rememberRunningSet(ids)
        rememberTask(ids[0])
      }
    } catch (err) {
      // Not an ownership question — `getRunningEntries` never refuses for
      // that reason — so this is a genuine failure (a degraded database, a
      // lost connection). It must not escape: `persistRunning` is invoked
      // from `useTimerHeartbeat` without being awaited, so an uncaught
      // rejection here becomes an unhandled rejection every 15 seconds,
      // forever. Logged rather than swallowed, unlike the refusals below —
      // this one is not expected, and someone should be able to notice it.
      //
      // The previous set is deliberately kept: a degraded database must not
      // make every running timer vanish from the screen. Banking stays safe
      // regardless, because the store refuses a write from a non-owner.
      log.error('could not re-read running entries', err)
    }

    // AFTER the reconciliation, from the reconciled length. A speed computed
    // before the read would still bank at full rate beside another device's
    // half rate (150% of wall clock), re-read or not.
    const speed = speedFor(runningEntries.value.length)

    // An entry that appeared on another device during this beat has no segment
    // yet, and the loop below skips segment-less entries — so without this it
    // would never display at all.
    for (const e of runningEntries.value) {
      if (!segments.has(e.id)) segments.set(e.id, segmentFor(e, now, speed))
    }

    for (const e of runningEntries.value) {
      const seg = segments.get(e.id)
      if (!seg) continue
      // Belt and braces beside the reconciliation above: never bank a finished
      // entry. The reconciliation is what actually removes it; this makes
      // `set_entry_duration`'s finished-entry carve-out unreachable from the
      // heartbeat even if the set ever goes stale again.
      if (e.endTime !== null) continue

      if (!ownedByThisDevice(e)) {
        // Two reasons to adopt an entry: nobody owns it, or its owner has been
        // silent for two minutes.
        const unclaimed = e.ownerDeviceId === null
        if (device.id !== null && (unclaimed || isStale(e.heartbeatAt, now))) {
          try {
            Object.assign(e, await repo.claimRunningEntry(e.id, device.id))
          } catch (err) {
            // the owner is still beating, or another device claimed it first:
            // normal. Anything else (a broken database) is not.
            if (!isClaimRefusal(err)) log.error(`could not claim entry ${e.id}`, err)
          }
        }
      }

      if (!ownedByThisDevice(e)) {
        // Still not ours: show it, never write it.
        segments.set(e.id, segmentFor(e, now, speed))
        continue
      }

      const banked = Math.round(liveCreditedMs(seg, now))
      segments.set(e.id, { bankedMs: banked, segmentStartMs: now, speed })
      if (!persist || frozen) continue
      try {
        await repo.setEntryDuration(e.id, banked, await thisDeviceId())
      } catch (err) {
        if (isOwnerRefusal(err)) {
          // The handover loser's path. Another device claimed this entry
          // between the read above and this write, so the store refused it.
          // Refresh so the next beat's (and this beat's segment) sees the new
          // owner and stops trying — guarded, because a failure fetching the
          // correction must not replace one uncaught rejection with another.
          // Not surfaced to the user: losing ownership is normal, and the
          // entry is still running and still counting up on screen.
          try {
            const fresh = (await repo.getRunningEntries()).find((r) => r.id === e.id)
            if (fresh) Object.assign(e, fresh)
          } catch (refreshErr) {
            log.error(`could not refresh entry ${e.id} after losing it`, refreshErr)
          }
        } else {
          // Anything else is not normal: a bare `catch {}` here cannot tell
          // "you are not the owner" from "disk is full", and the latter would
          // then silently stop credited time accruing with no signal at all.
          log.error(`could not bank entry ${e.id}`, err)
        }
      }
    }
  }

  async function init() {
    markLocalMutation()
    try {
      const repo = await getRepository()
      const device = useDeviceStore()
      // Ownership decides how each segment is seeded, so the id must be known
      // before the first seeding, not after it.
      await device.load()
      const open = await repo.getRunningEntries()
      runningEntries.value = open
      const now = clockNow()
      const speed = speedFor(open.length)
      // This device's own clock is ahead of storage, which only holds the last
      // beat (up to 15 s old): re-seeding from it would make the clock jump back
      // every time a page reads the set again. Another device's entry is
      // re-derived from its owner's beat, as always.
      const previous = new Map(segments)
      segments.clear()
      for (const e of open) {
        const kept = ownedByThisDevice(e) ? previous.get(e.id) : undefined
        segments.set(
          e.id,
          kept
            ? { bankedMs: liveCreditedMs(kept, now), segmentStartMs: now, speed }
            : segmentFor(e, now, speed),
        )
      }
      // Every device's entries: the timers are one shared set, so a group
      // started on another device is what a Play here resumes once it is
      // paused. It cannot open a second entry for a task still running: while
      // anything runs, the transport pauses rather than plays.
      markLocalMutation() // the set this device knows is now this one
      if (open.length) {
        rememberTask(open[0].taskId)
        rememberRunningSet(open.map((e) => e.taskId))
      }
      // Set even when `open` is empty: "this device has none of its own" is
      // itself a completed answer, and `discover()` needs exactly that answer,
      // not "an answer that happens to be non-empty".
      initialized = true
      loaded.value = true
    } catch (e) {
      // Left false: a failed load has not actually established what this
      // device owns, and letting discover() proceed on that basis would be
      // the same unordered-read race this flag exists to prevent.
      error.value = describeError(e)
    }
  }

  // Starting a task makes it active again — the single place every start path
  // reactivates a done task (task list, running-task popup, taskbar), mirroring
  // the task-list behavior so the two never diverge.
  async function reactivateIfDone(taskId: string): Promise<void> {
    const tasks = useTasksStore()
    if (tasks.lookup.get(taskId)?.done) {
      await tasks.toggleDone(taskId, false)
      await tasks.loadAll()
    }
  }

  /** Switch: stop all running, then start only this task. */
  async function start(taskId: string, note: string): Promise<TimeEntry> {
    usePlanStore().guardTask(taskId) // a read-only task's timer cannot start
    error.value = null
    markLocalMutation() // opens the window; any beat already reading is now stale
    try {
      await useBreaksStore().endIfRunning() // work and a break never overlap
      await reactivateIfDone(taskId)
      // switching from one running task to another is no new start of work
      const wasRunning = runningEntries.value.length > 0
      await stopAll()
      const repo = await getRepository()
      const entry = await repo.startTimer(taskId, note, await thisDeviceId())
      runningEntries.value = [...runningEntries.value, entry]
      segments.set(entry.id, { bankedMs: 0, segmentStartMs: clockNow(), speed: 1 })
      markLocalMutation() // closes it: the new set is published locally
      rememberTask(taskId)
      rememberRunningSet([taskId]) // active set is now just this task
      if (!wasRunning) playSoundEffect('start')
      telemetry.track('timer_started', { alongside: false })
      return entry
    } catch (e) {
      error.value = describeError(e)
      throw e
    }
  }

  /** Add a task to the running set without stopping the others. */
  async function startAlongside(taskId: string, note: string): Promise<TimeEntry> {
    usePlanStore().guardTask(taskId)
    error.value = null
    markLocalMutation()
    try {
      await useBreaksStore().endIfRunning() // work and a break never overlap
      await reactivateIfDone(taskId)
      // joining a running set adds a task to work already going on
      const wasRunning = runningEntries.value.length > 0
      const repo = await getRepository()
      const now = clockNow()
      await rebalance(now) // bank existing at old speed
      // Align the new entry's sub-second phase with the primary (first-started) entry
      // so their displayed clocks' blinking colons stay in sync.
      const syncMs = primaryEntry.value
        ? (segments.get(primaryEntry.value.id)?.bankedMs ?? 0) % 1000
        : 0
      const entry = await repo.startTimer(taskId, note, await thisDeviceId())
      runningEntries.value = [...runningEntries.value, entry]
      segments.set(entry.id, { bankedMs: syncMs, segmentStartMs: now, speed: 1 })
      markLocalMutation() // before the rebalance below, so that one may publish
      await rebalance(now) // apply new speed to everyone (incl. the new one)
      rememberRunningSet(runningEntries.value.map((e) => e.taskId))
      if (!wasRunning) playSoundEffect('start')
      telemetry.track('timer_started', { alongside: true })
      return entry
    } catch (e) {
      error.value = describeError(e)
      throw e
    }
  }

  /** Bank + close one running entry, then rebalance the rest. */
  async function stop(id: string) {
    const entry = runningEntries.value.find((e) => e.id === id)
    // Another device's entry not yet seen by a beat is credited as `stopAll`
    // credits it: from its owner's last beat.
    const seg =
      segments.get(id) ??
      (entry ? segmentFor(entry, clockNow(), speedFor(runningEntries.value.length)) : undefined)
    if (!seg) return
    error.value = null
    markLocalMutation()
    try {
      const repo = await getRepository()
      const now = clockNow()
      const banked = Math.round(liveCreditedMs(seg, now))
      await repo.stopTimer(id, banked)
      segments.delete(id)
      const stoppedEntry = runningEntries.value.find((e) => e.id === id)
      if (stoppedEntry) useTasksStore().recordFinished(stoppedEntry, banked)
      runningEntries.value = runningEntries.value.filter((e) => e.id !== id)
      markLocalMutation()
      await rebalance(now)
      // stopping one task ends it — drop it from the resume set (don't restart it)
      rememberRunningSet(runningEntries.value.map((e) => e.taskId))
    } catch (e) {
      error.value = describeError(e)
      throw e
    }
  }

  /** Stop every running timer, on every device (pause-all). The timers are
   *  one shared set — what runs on the desktop runs here too — so pausing or
   *  switching here ends it everywhere, as the AI assistant's start does. The
   *  resume set is preserved as-is so a single Play brings the whole group
   *  back. Idle handling (`stopAllAt`) stays owner-only: being away from one
   *  machine says nothing about work on another. */
  async function stopAll() {
    if (runningEntries.value.length === 0) return
    error.value = null
    markLocalMutation()
    try {
      const repo = await getRepository()
      const device = useDeviceStore()
      await device.load()
      const now = clockNow()
      const stopped = new Set<string>()
      for (const e of runningEntries.value) {
        // Another device's entry is credited as `stop(id)` credits it:
        // re-derived from its owner's last beat (`segmentFor`).
        const seg = segments.get(e.id) ?? segmentFor(e, now, speedFor(runningEntries.value.length))
        const banked = Math.round(liveCreditedMs(seg, now))
        await repo.stopTimer(e.id, banked)
        segments.delete(e.id)
        useTasksStore().recordFinished(e, banked)
        stopped.add(e.id)
      }
      runningEntries.value = runningEntries.value.filter((e) => !stopped.has(e.id))
      markLocalMutation()
    } catch (e) {
      error.value = describeError(e)
      throw e
    }
  }

  /** Stop every running timer, on any device, whose task is in one of
   *  `projectIds` — before those projects are archived. */
  async function stopInProjects(projectIds: ReadonlySet<string>) {
    if (runningEntries.value.length === 0) return
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const inScope = new Set(all.filter((t) => projectIds.has(t.projectId)).map((t) => t.id))
    for (const e of runningEntries.value.filter((x) => inScope.has(x.taskId))) await stop(e.id)
  }

  /** Resume a set of tasks in parallel (used by Play after a stop). */
  async function resumeTasks(taskIds: string[]) {
    const ids = [...taskIds] // snapshot: start/startAlongside mutate the resume set
    if (ids.length === 0) return
    await start(ids[0], '')
    for (let i = 1; i < ids.length; i++) await startAlongside(ids[i], '')
  }

  /**
   * The heartbeat's re-read and every download's re-read, one at a time (see
   * `createCoalescingQueue`). `now` is taken when a run starts, not when it was
   * asked for: a re-read that waited behind another must not bank up to a
   * moment already in the past.
   */
  const reread = createCoalescingQueue((persist) => rebalance(clockNow(), persist))

  /**
   * Stops every timer write until the returned `thaw` is called, after the
   * re-read already running (and its writes) has finished. A restore calls it
   * before replacing all data; the app reloads afterwards, so `thaw` is only
   * for a restore that failed.
   */
  async function freezeWrites(): Promise<() => void> {
    frozen = true
    await reread(false) // waits for the run in flight; the follow-up is a no-op
    return () => {
      frozen = false
    }
  }

  /** Persist banked durations for all running timers (called by the heartbeat). */
  async function persistRunning() {
    if (runningEntries.value.length === 0) return
    await reread(true)
  }

  /**
   * Re-read the running set: timers another device started or stopped.
   *
   * Called after every download from another device (`stores/sync.ts`) and,
   * while nothing runs here, on `useRemoteTimerDiscovery`'s beat. Also while
   * this device runs timers of its own: waiting for the next heartbeat instead
   * left another device's stop on screen for up to 15 seconds, and kept this
   * device banking at the old speed — full rate beside the other device's half
   * — for just as long.
   *
   * `persist` is false: discovery is a read. The one write it may still cause
   * is `rebalance`'s claim of an unowned or two-minute-silent entry, which is
   * the same rule the heartbeat applies and must not diverge from it. Queued
   * with the heartbeat's own re-read, so the two never interleave.
   *
   * A no-op until `init()` has completed once: before that, `runningEntries`
   * is indistinguishable from "genuinely idle" and "hasn't loaded yet", and
   * `useRemoteTimerDiscovery`'s first beat fires synchronously during setup,
   * ahead of the component's own `await timer.init()`. Proceeding anyway would
   * race `init()`'s read of the running set with this one, unordered.
   */
  async function discover() {
    if (!initialized) return
    await reread(false)
  }

  /**
   * Idle/closed: close every running entry at `idleStartIso`. `awayMs` is time
   * that accrued *while the user was away* — because the heartbeat keeps banking
   * through an idle period, that away time is already in each entry's credited
   * total, so we subtract each entry's share (`awayMs × its speed`) to roll the
   * saved duration back to when the user stepped away. Pass 0 for the app-closed
   * case, where the offline gap was never credited in the first place.
   *
   * A timer started after `idleStartIso` is left running: it did not run while
   * the user was away (they started it on their way back, or it came from
   * another device), and ending it then would end it before it began.
   * Returns the entries it stopped.
   */
  async function stopAllAt(idleStartIso: string, awayMs = 0): Promise<TimeEntry[]> {
    if (runningEntries.value.length === 0) return []
    error.value = null
    markLocalMutation()
    try {
      const repo = await getRepository()
      const device = useDeviceStore()
      await device.load()
      // Only this device's timers. Idle means "this user stepped away from this
      // machine" — it says nothing about a timer running on their desktop, and
      // closing that one at this machine's idle timestamp would be a billing
      // error on someone else's clock.
      const idleStartMs = Date.parse(idleStartIso)
      const mine = runningEntries.value.filter(
        (e) => ownedByThisDevice(e) && Date.parse(e.startTime) < idleStartMs,
      )
      if (mine.length === 0) return []
      const now = clockNow()
      const stopped = new Set<string>()
      for (const e of mine) {
        const seg = segments.get(e.id)
        const credited = seg ? liveCreditedMs(seg, now) : e.durationMs
        const idleShare = seg ? awayMs * seg.speed : 0
        const banked = Math.max(0, Math.round(credited - idleShare))
        // as Stop ends a timer, so it is left without an owner or a beat
        await repo.stopTimer(e.id, banked, { endTime: idleStartIso })
        segments.delete(e.id)
        useTasksStore().recordFinished(e, banked)
        stopped.add(e.id)
      }
      // Not `= []`: a timer running on another machine is still running, and
      // dropping it here would make it vanish from this device's display.
      runningEntries.value = runningEntries.value.filter((e) => !stopped.has(e.id))
      markLocalMutation()
      return mine
    } catch (e) {
      error.value = describeError(e)
      throw e
    }
  }

  /**
   * The app was closed and the user says they worked meanwhile: credit `awayMs`
   * to this device's timers at their share, as if the app had stayed open.
   */
  async function creditAway(awayMs: number) {
    markLocalMutation()
    const now = clockNow()
    for (const e of runningEntries.value.filter((r) => ownedByThisDevice(r))) {
      const seg = segments.get(e.id)
      if (!seg) continue
      const bankedMs = liveCreditedMs(seg, now) + awayMs * seg.speed
      segments.set(e.id, { ...seg, bankedMs, segmentStartMs: now })
    }
    markLocalMutation() // before the rebalance below, so that one may publish
    await rebalance(now)
  }

  /** Idle: close all at `idleStartIso` (dropping `awayMs` of away time), then resume the same tasks fresh. */
  async function discardIdleAndResumeAll(idleStartIso: string, awayMs = 0) {
    markLocalMutation()
    const device = useDeviceStore()
    await device.load()
    // Only restart what stopAllAt actually stopped. A timer it left running (on
    // another machine, or started after the user left) would get a second entry
    // for its task, crediting the same work twice.
    // Nor a to-do: an entry an old app left on one is stopped, never restarted.
    // Nor a task the plan made read-only meanwhile: the server would refuse it.
    const taskStore = useTasksStore()
    const plan = usePlanStore()
    const tasks = (await stopAllAt(idleStartIso, awayMs))
      .filter((e) => {
        const task = taskStore.lookup.get(e.taskId)
        return !task || (tracksTime(task.taskType) && plan.taskEditable(task))
      })
      .map((e) => ({ taskId: e.taskId, note: e.note }))
    const repo = await getRepository()
    const now = clockNow()
    for (const t of tasks) {
      const entry = await repo.startTimer(t.taskId, t.note, await thisDeviceId())
      runningEntries.value = [...runningEntries.value, entry]
      segments.set(entry.id, { bankedMs: 0, segmentStartMs: now, speed: 1 })
    }
    markLocalMutation() // before the rebalance below, so that one may publish
    await rebalance(now)
    if (primaryEntry.value) rememberTask(primaryEntry.value.taskId)
  }

  return {
    runningEntries,
    loaded,
    primaryEntry,
    error,
    lastTaskId,
    lastRunningTaskIds,
    startMs,
    isTaskRunning,
    liveCreditedFor,
    totalLiveCreditedMs,
    init,
    start,
    startAlongside,
    stop,
    stopAll,
    stopInProjects,
    resumeTasks,
    persistRunning,
    freezeWrites,
    stopAllAt,
    discardIdleAndResumeAll,
    creditAway,
    discover,
  }
})
