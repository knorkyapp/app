import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getSyncBackend } from '@/platform'
import { reloadSynced, syncedDataFingerprint } from './reloadSynced'
import { useTimerStore } from './timer'
import { pendingCount } from '@/utils/syncErrors'
export { SYNC_STATUS_EVENT, SYNC_APPLIED_EVENT } from '@/platform/events'

export type { SyncState as SyncStateName, SyncStatusView } from '@/sync/status'
export type { Prepared, FirstRunChoice } from '@/sync/controller'
export type { Rejection } from '@/sync/rejections'
export type { ChangeRecord } from '@/sync/api'
import type { SyncStatusView } from '@/sync/status'
import type { Prepared, FirstRunChoice } from '@/sync/controller'
import type { Rejection } from '@/sync/rejections'
import type { ChangeRecord } from '@/sync/api'
import { createLogger } from '@/utils/log'
import { changedTables } from '@/storage/sql/dataFingerprint'
import type { DataFingerprint } from '@/storage/Repository'
import type { SyncedTable } from '@/sync/tables'
import { keepReads } from '@/storage/sql/sharedReads'
import { CATCH_UP_LIMIT_MS, catchUpState } from '@/sync/catchUp'
import { appendEvent, eventsBetween, type SyncLogEntry, type SyncLogEvent } from '@/sync/syncLog'
import type { SyncDiagnostics } from '@/sync/diagnostics'
export type { SyncLogEntry } from '@/sync/syncLog'
export type { SyncDiagnostics } from '@/sync/diagnostics'

const log = createLogger('sync')

/**
 * How long to wait, after the *last* `<slug>://sync-applied` event in a
 * burst, before actually reloading. A checkpoint that lands many rows at
 * once (someone's first back-fill, a big edit uploaded from another device)
 * fires the event once per row PowerSync's stream reports, and reloading
 * every store on each of those would thrash them for no visible benefit —
 * one reload once the burst settles shows exactly the same result.
 */
export const RELOAD_DEBOUNCE_MS = 500

/**
 * The longest a continuous stream of `sync-applied` events may delay a
 * reload. Plain trailing debounce alone never fires while events keep
 * arriving inside the window — harmless for a bounded burst (it settles),
 * but a steady trickle of small changes (several people editing at once)
 * would then never reload at all. Capping the wait at this many ms since the
 * *first* event in the current burst guarantees at least one reload every
 * `RELOAD_MAX_WAIT_MS`, however long the stream continues.
 */
export const RELOAD_MAX_WAIT_MS = 2000

/** How long after the launch's wait the page's first reads may use what the
 *  wait has read already (`keepReads`), in ms. */
const FIRST_READS_MS = 1000

/**
 * The sync store: the status the UI shows, the changes the server refused,
 * and the plumbing that keeps every other store's data fresh when another
 * device's changes arrive. The platform's sync backend (`@/platform`) does
 * the work: the desktop's Rust commands, or the shared TypeScript stack in
 * the browser.
 */
export const useSyncStore = defineStore('sync', () => {
  const status = ref<SyncStatusView | null>(null)
  const rejections = ref<Rejection[]>([])
  // Bumped once per completed reload (never per event — see `scheduleReload`).
  // A screen that reads straight from the repository instead of through a
  // store that itself refreshes on `sync-applied` (`ReportView.vue`,
  // `useDashboardStats.ts`, `pages/clients/index.vue`, `TaskHistory.vue`)
  // is told by this to refetch, through `useSyncedChange`.
  const revision = ref(0)
  // The tables the last reload was for; null: all of them. For `useSyncedChange`.
  let reloadedTables: ReadonlySet<SyncedTable> | null = null

  /** The stores are fresh: the screens that read for themselves read again. */
  function announceReload(changed: ReadonlySet<SyncedTable> | null = null): void {
    reloadedTables = changed
    revision.value++
  }

  /** Whether the reload just announced was for one of `tables`. */
  function reloadedAny(tables: readonly SyncedTable[]): boolean {
    const reloaded = reloadedTables
    return reloaded === null || tables.some((table) => reloaded.has(table))
  }

  // *Resync from the server*, shared by every place that offers it (status
  // bar, Settings → Sync), so two of them can never run at once. Set to
  // the waiting count when changes still waiting to upload refused it
  // (`PENDING:<n>`); the status bar's SyncPendingDialog is open meanwhile.
  const resyncPending = ref<number | null>(null)
  const resyncBusy = ref(false)
  const resyncError = ref<string | null>(null)
  /**
   * True while this device waits for its first sync with the account to
   * finish (just signed in, or rebuilt), as last answered by
   * `firstSyncPending()` in the first-sync gate. Empty lists mean "still
   * downloading" then, not "none".
   */
  const firstSyncWaiting = ref(false)
  /**
   * True while the web app, opened on the copy the browser kept, waits for
   * its first sync of this launch (`sync/catchUp.ts`): the screens show
   * "loading" instead of data that may be days old.
   */
  const catchingUp = ref(false)
  let catchUpSince = 0
  /** Whether the reload for the launch's first sync has begun. */
  let launchReadBegun = false
  let stopKeepingReads: (() => void) | null = null
  let catchUpTimer: ReturnType<typeof setTimeout> | null = null
  /** What happened to sync since the app started, oldest first (`syncLog.ts`). */
  const events = ref<SyncLogEntry[]>([])
  let eventId = 0

  function record(event: SyncLogEvent): void {
    events.value = appendEvent(events.value, event, Date.now(), ++eventId)
  }

  /** A new status: what changed goes into the log, then it is shown. */
  function show(view: SyncStatusView): void {
    for (const event of eventsBetween(status.value, view)) record(event)
    status.value = view
    if (catchingUp.value && catchUpState(view, catchUpSince) === 'cannot') endCatchUp()
  }

  /**
   * Holds the screens back from the app's first moment, before the browser's
   * database is open. Without it the page mounts, reads everything, makes
   * way for `beginCatchUp` and reads it all again afterwards. Who calls this
   * ends it: with `beginCatchUp`, or `endCatchUp` when there is nothing to
   * wait for.
   */
  function holdScreens(): void {
    catchingUp.value = true
    stopKeepingReads ??= keepReads()
  }

  /** Starts waiting for the launch's first sync, for `CATCH_UP_LIMIT_MS` at most. */
  function beginCatchUp(): void {
    catchingUp.value = true
    launchReadBegun = false
    catchUpSince = Date.now()
    if (catchUpTimer !== null) clearTimeout(catchUpTimer)
    catchUpTimer = setTimeout(endCatchUp, CATCH_UP_LIMIT_MS)
  }

  /** Stops waiting: the screens show what the browser has. */
  function endCatchUp(): void {
    catchingUp.value = false
    if (stopKeepingReads !== null) {
      // the pages mount now, and read
      setTimeout(stopKeepingReads, FIRST_READS_MS)
      stopKeepingReads = null
    }
    if (catchUpTimer !== null) clearTimeout(catchUpTimer)
    catchUpTimer = null
  }

  const isCaughtUp = () => catchUpState(status.value, catchUpSince) === 'caught-up'

  /** After a reload: the screens read fresh data now, if the sync was in. */
  function settleCatchUp(): void {
    if (catchingUp.value && isCaughtUp()) endCatchUp()
  }

  // Guards against subscribing twice: `load()` can be called from more than
  // one mounted component without each one opening its own listener. Set
  // only once both listeners are actually in place: if the first `listen`
  // call throws, a later `load()` call must still be able to retry, not
  // believe it is already subscribed to nothing.
  let subscribed = false
  let reloadTimer: ReturnType<typeof setTimeout> | null = null
  // When the current reload burst started (`Date.now()`), so the debounce
  // below can enforce `RELOAD_MAX_WAIT_MS` since the *first* event rather
  // than only ever measuring from the latest one.
  let burstStartedAt: number | null = null
  // The data's fingerprint when the stores were last reloaded (see
  // `reloadAfterSync`); null until the first reload.
  let reloadedFingerprint: DataFingerprint | null = null

  /**
   * Whether the launch-time `ensureDefault` gate (`App.vue`) must still
   * wait: sync is on for this device but has not yet caught up with the
   * account. A pure DB read (`sync_first_sync_pending` /
   * `SyncController::first_sync_pending`) — unlike deriving this from
   * `status`, it cannot race the controller's own spawned `resume()` at
   * launch, which could let a signed-in device create a local default
   * workspace that permanently duplicates itself once the real sync catches
   * up. False outside Tauri, and false forever on an install that
   * never signs in (triggers are never installed, so the DB read itself
   * answers `false`).
   */
  async function firstSyncPending(): Promise<boolean> {
    return (await getSyncBackend()).firstSyncPending()
  }

  /** Refused changes, newest first. `includeDismissed` mirrors the command. */
  async function loadRejections(includeDismissed = false): Promise<void> {
    rejections.value = await (await getSyncBackend()).rejections(includeDismissed)
  }

  /** Reload every store that mirrors a synced table, then let the timer store
   *  re-read the running set — whether or not a timer runs here — so a timer
   *  started or stopped on another device shows within this reload, not at
   *  the next heartbeat. The timer comes after the tasks on purpose: a timer
   *  for a task that also just arrived would otherwise show without a name.
   *
   *  Only what shows a table that changed is read again.
   *
   *  A checkpoint that carried only heartbeats — every 15 s while a timer runs
   *  anywhere — leaves the data's fingerprint where the last reload found it.
   *  Then the timer's re-read alone brings the running entry up to date. The
   *  fingerprint is read before the reload, so a change landing during it
   *  still differs next time. */
  async function reloadAfterSync(): Promise<void> {
    const fingerprint = await syncedDataFingerprint()
    const changed =
      fingerprint !== null && reloadedFingerprint !== null
        ? changedTables(reloadedFingerprint, fingerprint)
        : null
    if (changed?.size === 0) {
      await useTimerStore().discover()
      settleCatchUp()
      return
    }
    await reloadSynced(changed)
    reloadedFingerprint = fingerprint
    await useTimerStore().discover()
    announceReload(changed)
    settleCatchUp()
  }

  function clearReloadTimer(): void {
    if (reloadTimer !== null) {
      clearTimeout(reloadTimer)
      reloadTimer = null
    }
  }

  function runReload(): void {
    clearReloadTimer()
    burstStartedAt = null
    reloadAfterSync().catch((e) => {
      log.error('could not reload the app after another device’s change', e)
    })
  }

  /**
   * Debounces a `sync-applied` event into one reload — `RELOAD_DEBOUNCE_MS`
   * after the last event, but never later than `RELOAD_MAX_WAIT_MS` after the
   * first one in the current burst, so a continuous stream still reloads
   * regularly instead of waiting forever for a gap that never comes.
   *
   * The launch's first sync is read at once: it is complete when it is
   * announced, and the screens wait for nothing else.
   */
  function scheduleReload(): void {
    if (!launchReadBegun && catchingUp.value && isCaughtUp()) {
      launchReadBegun = true
      runReload()
      return
    }
    const now = Date.now()
    if (burstStartedAt === null) burstStartedAt = now
    clearReloadTimer()
    const sinceBurstStart = now - burstStartedAt
    const wait = Math.min(RELOAD_DEBOUNCE_MS, Math.max(0, RELOAD_MAX_WAIT_MS - sinceBurstStart))
    reloadTimer = setTimeout(runReload, wait)
  }

  /**
   * Subscribes to the two sync events and fetches the status last published —
   * in that order, on purpose. A status published by the launch-time resume
   * between the two calls would otherwise never reach this store: the event
   * that carried it already fired, and `sync_status` only remembers the most
   * recent one, not a backlog. (This ordering only protects against missing
   * an *event*; it does not make `status` itself safe to use for the launch
   * default-workspace decision — see `firstSyncPending`'s doc for why that
   * needs a separate, race-free query instead.)
   *
   * Also loads the rejections list once, so a rejection from an earlier
   * session is visible immediately rather than waiting for the next status
   * event whose count happens to be higher than this store's own start-up
   * default of zero.
   */
  async function load(): Promise<void> {
    if (subscribed) return
    const backend = await getSyncBackend()
    const unlistenStatus = await backend.onStatus((view) => {
      const previousRejections = status.value?.rejections ?? 0
      show(view)
      if (view.rejections > previousRejections) void loadRejections()
    })
    try {
      await backend.onApplied(() => {
        record({ kind: 'received', count: 1 })
        scheduleReload()
      })
    } catch (e) {
      unlistenStatus()
      throw e
    }
    subscribed = true
    show(await backend.status())
    await loadRejections()
  }

  /** What the first-sign-in flow needs to decide whether to ask the user. */
  async function prepare(): Promise<Prepared> {
    return (await getSyncBackend()).prepare()
  }

  /** Turns sync on after a first sign-in. */
  async function enable(choice: FirstRunChoice): Promise<void> {
    await (await getSyncBackend()).enable(choice)
  }

  /** Sign-out's sync half. `force` copies pending changes into the rejections
   *  list instead of refusing — see `sync_disable`'s `PENDING:<n>` error. */
  async function disable(force: boolean): Promise<void> {
    await (await getSyncBackend()).disable(force)
  }

  /** Resync from the server. Same `force`/`PENDING:<n>` convention as `disable`. */
  async function reset(force: boolean): Promise<void> {
    await (await getSyncBackend()).reset(force)
  }

  /**
   * The resync flow: `reset(force)`, remembering a `PENDING:<n>` refusal in
   * `resyncPending` instead of throwing, and any other failure in
   * `resyncError`. A call while one is running is ignored.
   */
  async function resync(force = false): Promise<void> {
    if (resyncBusy.value) return
    resyncBusy.value = true
    resyncError.value = null
    record({ kind: 'resyncStarted' })
    try {
      await reset(force)
      resyncPending.value = null
      record({ kind: 'resyncDone' })
    } catch (e) {
      const n = pendingCount(e)
      resyncPending.value = n
      // changes still waiting are a question the dialog asks, not a failure
      if (n === null) {
        resyncError.value = e instanceof Error ? e.message : String(e)
        record({ kind: 'resyncFailed', message: resyncError.value })
      }
    } finally {
      resyncBusy.value = false
    }
  }

  /** Closes the resync's pending question without resyncing. */
  function cancelResync(): void {
    resyncPending.value = null
  }

  /** Marks a rejection as seen. */
  async function dismiss(id: number): Promise<void> {
    await (await getSyncBackend()).dismissRejection(id)
    rejections.value = rejections.value.filter((r) => r.id !== id)
  }

  /**
   * Puts a kept change's row back on this device from its snapshot, queued
   * for upload, then reloads what shows it: the list, and the stores the row
   * belongs to.
   */
  async function restore(id: number): Promise<void> {
    await (await getSyncBackend()).restoreRejection(id)
    await loadRejections()
    await reloadSynced()
    announceReload()
  }

  /**
   * Puts several refused changes back, then re-reads once: `run` restores
   * them one by one through the function it is given, in its own order.
   */
  async function restoreMany<T>(run: (restoreOne: (id: number) => Promise<void>) => Promise<T>) {
    const backend = await getSyncBackend()
    try {
      return await run((id) => backend.restoreRejection(id))
    } finally {
      await loadRejections()
      await reloadSynced()
      announceReload()
    }
  }

  /** Everything known about sync here, for the sync details' expert mode. */
  async function diagnostics(): Promise<SyncDiagnostics | null> {
    return (await getSyncBackend()).diagnostics()
  }

  /** One row's change history from the server, newest first. */
  async function history(table: string, rowId: string): Promise<ChangeRecord[]> {
    return (await getSyncBackend()).history(table, rowId)
  }

  return {
    status,
    rejections,
    revision,
    announceReload,
    reloadedAny,
    resyncPending,
    resyncBusy,
    resyncError,
    firstSyncWaiting,
    catchingUp,
    holdScreens,
    beginCatchUp,
    endCatchUp,
    events,
    load,
    firstSyncPending,
    prepare,
    enable,
    disable,
    reset,
    resync,
    cancelResync,
    loadRejections,
    dismiss,
    restore,
    restoreMany,
    history,
    diagnostics,
  }
})
