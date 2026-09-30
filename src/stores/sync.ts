import { defineStore } from 'pinia'
import { ref } from 'vue'
import { isTauri } from '@/storage'
import { reloadSynced } from './reloadSynced'
import { useTimerStore } from './timer'
import { pendingCount } from '@/utils/syncErrors'
import { APP_SLUG } from '@/config/app'

/** Emitted by `src-tauri/src/sync/controller.rs`, which builds the same names. */
export const SYNC_STATUS_EVENT = `${APP_SLUG}://sync-status`
export const SYNC_APPLIED_EVENT = `${APP_SLUG}://sync-applied`

/** Mirrors `sync::status::SyncState` (`src-tauri/src/sync/status.rs`). */
export type SyncStateName =
  | 'off'
  | 'connecting'
  | 'online'
  | 'offline'
  | 'paused'
  | 'signin'
  | 'stuck'
  /** Sync here was turned on by another account; `message` names it. */
  | 'switched'

/** Mirrors `sync::controller::SyncStatusView`, the shape `sync_status` returns
 *  and `<slug>://sync-status` carries. */
export interface SyncStatusView {
  state: SyncStateName
  uploading: boolean
  downloading: boolean
  lastSyncedAt: string | null
  pending: number
  rejections: number
  message: string | null
}

/** Mirrors `sync::controller::Prepared`, what `sync_prepare` returns. */
export interface Prepared {
  alreadyEnabled: boolean
  localRows: number
  serverHasData: boolean
  /** The account sync is on for here when it is not the one signed in. */
  switchedFrom: string | null
}

/** The wire values `sync_enable` accepts. */
export type FirstRunChoice = 'connect' | 'upload' | 'discard'

/** Mirrors `sync::rejections::Rejection`, one entry of `sync_rejections`. */
export interface Rejection {
  id: number
  tableName: string
  rowId: string
  op: string
  data: string | null
  localRow: string | null
  code: number
  reason: string
  rejectedAt: string
  dismissedAt: string | null
}

/** Mirrors `sync::http::ChangeRecord`, one entry of `sync_history`. */
export interface ChangeRecord {
  seq: number
  deviceId: string
  operation: string
  status: string
  changed: unknown
  previous: unknown | null
  clientTime: string | null
  appliedAt: string
}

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

/**
 * The desktop-only sync store: the status the UI shows, the changes the
 * server refused, and the plumbing that keeps every other store's data fresh
 * when another device's changes arrive.
 *
 * Every action is a no-op outside Tauri: sync itself is desktop-only (see
 * `docs/sync.md`), and the rest of the app must keep working on a build with
 * no Tauri bridge at all.
 */
export const useSyncStore = defineStore('sync', () => {
  const status = ref<SyncStatusView | null>(null)
  const rejections = ref<Rejection[]>([])
  // Bumped once per completed reload (never per event — see `scheduleReload`).
  // A screen that reads straight from the repository instead of through a
  // store that itself refreshes on `sync-applied` (`ReportView.vue`,
  // `useDashboardStats.ts`, `pages/clients/index.vue`, `TaskHistory.vue`)
  // watches this to know when to refetch.
  const revision = ref(0)
  // *Resync from the server*, shared by every place that offers it (status
  // bar, Settings → Account), so two of them can never run at once. Set to
  // the waiting count when changes still waiting to upload refused it
  // (`PENDING:<n>`); the status bar's SyncPendingDialog is open meanwhile.
  const resyncPending = ref<number | null>(null)
  const resyncBusy = ref(false)
  const resyncError = ref<string | null>(null)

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

  async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    const { invoke: call } = await import('@tauri-apps/api/core')
    return call<T>(cmd, args)
  }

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
    if (!isTauri()) return false
    return invoke<boolean>('sync_first_sync_pending')
  }

  /** Refused changes, newest first. `includeDismissed` mirrors the command. */
  async function loadRejections(includeDismissed = false): Promise<void> {
    if (!isTauri()) return
    rejections.value = await invoke<Rejection[]>('sync_rejections', { includeDismissed })
  }

  /** Reload every store that mirrors a synced table, then let the timer store
   *  notice a run started on another device. See `reloadSynced.ts` for why
   *  `timer.discover()` is the only re-read added here: the heartbeat already
   *  covers a *local* run on its own beat. */
  async function reloadAfterSync(): Promise<void> {
    await reloadSynced()
    await useTimerStore().discover()
    revision.value++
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
      console.error('sync: could not reload the app after another device’s change', e)
    })
  }

  /**
   * Debounces a `sync-applied` event into one reload — `RELOAD_DEBOUNCE_MS`
   * after the last event, but never later than `RELOAD_MAX_WAIT_MS` after the
   * first one in the current burst, so a continuous stream still reloads
   * regularly instead of waiting forever for a gap that never comes.
   */
  function scheduleReload(): void {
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
    if (!isTauri() || subscribed) return
    const { listen } = await import('@tauri-apps/api/event')
    const unlistenStatus = await listen<SyncStatusView>(SYNC_STATUS_EVENT, (event) => {
      const previousRejections = status.value?.rejections ?? 0
      status.value = event.payload
      if (event.payload.rejections > previousRejections) void loadRejections()
    })
    try {
      await listen(SYNC_APPLIED_EVENT, () => {
        scheduleReload()
      })
    } catch (e) {
      unlistenStatus()
      throw e
    }
    subscribed = true
    status.value = await invoke<SyncStatusView>('sync_status')
    await loadRejections()
  }

  /** What the first-sign-in flow needs to decide whether to ask the user. */
  async function prepare(): Promise<Prepared | undefined> {
    if (!isTauri()) return undefined
    return invoke<Prepared>('sync_prepare')
  }

  /** Turns sync on after a first sign-in. */
  async function enable(choice: FirstRunChoice): Promise<void> {
    if (!isTauri()) return
    await invoke<void>('sync_enable', { choice })
  }

  /** Sign-out's sync half. `force` copies pending changes into the rejections
   *  list instead of refusing — see `sync_disable`'s `PENDING:<n>` error. */
  async function disable(force: boolean): Promise<void> {
    if (!isTauri()) return
    await invoke<void>('sync_disable', { force })
  }

  /** Resync from the server. Same `force`/`PENDING:<n>` convention as `disable`. */
  async function reset(force: boolean): Promise<void> {
    if (!isTauri()) return
    await invoke<void>('sync_reset', { force })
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
    try {
      await reset(force)
      resyncPending.value = null
    } catch (e) {
      const n = pendingCount(e)
      resyncPending.value = n
      if (n === null) resyncError.value = e instanceof Error ? e.message : String(e)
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
    if (!isTauri()) return
    await invoke<void>('sync_dismiss_rejection', { id })
    rejections.value = rejections.value.filter((r) => r.id !== id)
  }

  /** One row's change history from the server, newest first. */
  async function history(table: string, rowId: string): Promise<ChangeRecord[]> {
    if (!isTauri()) return []
    return invoke<ChangeRecord[]>('sync_history', { table, rowId })
  }

  return {
    status,
    rejections,
    revision,
    resyncPending,
    resyncBusy,
    resyncError,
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
    history,
  }
})
