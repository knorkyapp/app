import type { AbstractPowerSyncDatabase, SyncStatus } from '@powersync/common'
import { PROTOCOL, SyncApi, takesProtocol, type AccessTokenSource, type ChangeRecord } from './api'
import { localRowCount, queueBackfill, queueBackfillRows } from './backfill'
import { SyncConnector } from './connector'
import {
  ErrorSince,
  queueDetails,
  type CredentialsSeen,
  type StreamDetails,
  type SyncDiagnostics,
} from './diagnostics'
import { NOT_SENT, clearServerState, counts, keepPending, pendingEntries } from './queue'
import {
  dismissRejection,
  listRejections,
  recordRejections,
  recordWithSnapshots,
  restoreRejection,
  snapshotRow,
  type Rejection,
} from './rejections'
import { dismissBackfilled, insertsWhoseRowIsGone, splitForResync } from './resyncQueue'
import { getOptional, type SyncSql } from './sql'
import {
  IDLE_SNAPSHOT,
  StatusTracker,
  classifyError,
  offView,
  statusView,
  type StatusSnapshot,
  type SyncStatusView,
} from './status'
import type { TableColumns } from './tables'
import { forgetTaskNumbers } from './taskNumbers'
import { installTriggers, removeTriggers, triggersInstalled } from './triggers'
import { wipeData } from './wipe'

/**
 * The sync controller: turning sync on and off, and the status the UI shows.
 * The same on every platform; what differs is behind `SyncPlatform`.
 *
 * Sync is on exactly while the CRUD triggers are installed: they are what
 * queues local writes for upload, and they survive a restart, so a device
 * that signed in last time resumes at launch. The controller owns the
 * transitions between on and off —
 *
 * - **first sign-in** (`prepare`, then `enable` with the user's choice),
 * - **launch** (`resume`),
 * - **sign-out** (`disable`),
 * - **resync from the server** (`reset`),
 * - **rebuilding the database** while signed in (`rebuild`)
 *
 * — and while connected, a watcher turns PowerSync's status into a
 * `SyncStatusView` and publishes it.
 *
 * Nothing the upload queue holds is ever dropped silently: sign-out, reset
 * and rebuild refuse while changes are waiting (`PENDING:<n>`), and when
 * forced they copy each waiting change into `sync_rejections` (code `0`)
 * before PowerSync's own state is cleared — except that a reset queues a
 * waiting insert again instead, since the server never had it.
 */

/** How a status or error message that needs "Resync from the server" starts. */
export const NEEDS_RESYNC = 'RESYNC_NEEDED'
/** How an error starts that refuses to connect another account's sync. */
export const SWITCHED = 'SWITCHED'

const SIGNED_OUT_REASON = 'not uploaded before signing out'
const RESYNC_REASON = "not uploaded before resyncing — the server's copy replaces this change"
/** A waiting insert whose row is no longer here: nothing to queue again. */
const LOST_INSERT_REASON = 'not uploaded — kept here'
const REBUILD_REASON = 'discarded when rebuilding the database'
const REBUILT_BUT_SYNCED = "the rebuilt database could not forget the server's state"

/** The watcher re-evaluates at least this often, so "stuck" appears on time. */
const TICK_MS = 30_000

/**
 * The priority PowerSync's core writes to `ps_sync_state` for a full,
 * non-partial checkpoint (`BucketPriority::SENTINEL`, `i32::MAX`).
 */
const FULL_SYNC_PRIORITY = 2_147_483_647

/** What the first-sign-in flow needs to decide whether to ask the user. */
export interface Prepared {
  /** Triggers are installed: this device already syncs, just connect. */
  alreadyEnabled: boolean
  /** Synced rows here, not counting the lone untouched default workspace. */
  localRows: number
  /** Whether the account already holds data. Not asked (and `false`) when
   *  already enabled: the answer would change nothing, and asking would make
   *  a device that is offline at launch unable to connect. */
  serverHasData: boolean
  /** The account sync is on for here, when it is not the one signed in. */
  switchedFrom: string | null
}

/** How a first sign-in treats the rows already on this device. */
export type FirstRunChoice = 'connect' | 'upload' | 'discard'

/** Who is signed in, and where their sync API is. */
export interface SyncSession {
  subject: string
  apiUrl: string
}

/** Flags that must survive a relaunch, kept outside the database. */
export interface SyncMarkers {
  /** A rebuild dropped the rows but could not clear PowerSync's state:
   *  connecting would never download them again. Only a resync clears it. */
  needsResync(): boolean
  setNeedsResync(needed: boolean): void
  /** The protocol version the sync API last refused (`426`), so a relaunch
   *  does not reconnect and fail again. */
  pausedFor(): number | null
  setPausedFor(protocol: number | null): void
  /** The subject of the account that turned sync on here. The triggers and
   *  the queue belong to that account; a launch signed in as anybody else
   *  must not connect them. */
  enabledFor(): string | null
  setEnabledFor(subject: string | null): void
}

/** Where the status goes. */
export interface SyncEvents {
  status(view: SyncStatusView): void
  /** Another device's changes have landed: the UI should reload. */
  applied(): void
}

/** What a platform hands the controller. */
export interface SyncPlatform {
  db: AbstractPowerSyncDatabase
  columns: TableColumns
  markers: SyncMarkers
  events: SyncEvents
  /** The value this device writes into `owner_device_id`. */
  deviceId: string
  /** Drop every app table and create them again from schema.sql, in the
   *  given write transaction. Keeps the CRUD triggers as they were. */
  rebuildTables(tx: SyncSql): Promise<void>
  /** Injectable for tests. */
  fetch?: typeof fetch
  now?: () => number
}

/** A forced sign-out, reset or rebuild was refused: this many changes wait. */
export class PendingError extends Error {
  constructor(readonly pending: number) {
    // The frontend matches on this prefix.
    super(`PENDING:${pending}`)
    this.name = 'PendingError'
  }
}

/** One at a time: two transitions never interleave. */
class Lock {
  private tail: Promise<unknown> = Promise.resolve()
  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn)
    this.tail = result.catch(() => undefined)
    return result
  }
}

export class SyncController {
  private readonly lock = new Lock()
  private api: SyncApi | null = null
  private connected = false
  private subject: string | null = null
  private paused = false
  /** Another tab syncs this browser's database (`standBy`). */
  private standby = false
  private latest: SyncStatusView = offView()
  private stopWatcher: (() => void) | null = null
  private readonly connector: SyncConnector
  /** The stream as the watcher last saw it, for the sync details. */
  private details: StreamDetails | null = null
  private credentials: CredentialsSeen | null = null

  constructor(private readonly platform: SyncPlatform) {
    this.paused = platform.markers.pausedFor() === PROTOCOL
    this.connector = new SyncConnector({
      // Empty while sync is halted: PowerSync retrying on its own reaches
      // nothing then.
      api: () => (this.connected ? this.api : null),
      columns: platform.columns,
      onPaused: (protocol) => this.pause(protocol),
      onCredentials: (endpoint) => {
        this.credentials = { endpoint, fetchedAt: this.isoNow() }
      },
    })
  }

  private get db() {
    return this.platform.db
  }

  private now(): number {
    return this.platform.now?.() ?? Date.now()
  }

  private isoNow(): string {
    return new Date(this.now()).toISOString()
  }

  // ---- reads ----

  /** The status last published, for a view that mounts after it was. */
  latestStatus(): SyncStatusView {
    return this.latest
  }

  /**
   * Whether the launch-time default-workspace gate must still wait: sync is
   * meant to be on here but has not yet caught up with the account. A pure
   * database read, so it cannot race `resume`.
   */
  async firstSyncPending(): Promise<boolean> {
    if (!(await triggersInstalled(this.db))) return false
    if (this.platform.markers.needsResync()) return true
    const done = await getOptional(this.db, 'SELECT 1 FROM ps_sync_state WHERE priority = ?', [
      FULL_SYNC_PRIORITY,
    ])
    return done === null
  }

  /** Everything the sync details' expert mode shows. Never a token. */
  async diagnostics(): Promise<SyncDiagnostics> {
    const markers = this.platform.markers
    return {
      platform: 'web',
      transition: false,
      connected: this.connected,
      subject: this.subject,
      paused: this.paused,
      pausedForProtocol: markers.pausedFor(),
      protocol: PROTOCOL,
      needsResync: markers.needsResync(),
      enabledFor: markers.enabledFor(),
      deviceId: this.platform.deviceId,
      apiUrl: this.api?.base ?? null,
      credentials: this.credentials,
      firstSyncPending: await this.firstSyncPending(),
      stream: this.connected ? this.details : null,
      queue: await queueDetails(this.db),
      logDir: null,
      standby: this.standby,
    }
  }

  rejections(includeDismissed: boolean): Promise<Rejection[]> {
    return listRejections(this.db, includeDismissed)
  }

  dismissRejection(id: number): Promise<void> {
    return this.db.writeTransaction((tx) => dismissRejection(tx, id))
  }

  /** Puts a kept change's row back from its snapshot; see `restoreRejection`. */
  restoreRejection(id: number): Promise<void> {
    return this.db.writeTransaction((tx) => restoreRejection(tx, this.platform.columns, id))
  }

  /** One row's change history from the server, newest first. */
  history(
    session: SyncSession,
    tokens: AccessTokenSource,
    table: string,
    rowId: string,
  ): Promise<ChangeRecord[]> {
    return this.apiFor(session, tokens).history(table, rowId)
  }

  /**
   * Deletes all of the account's data on the server, from every device. A
   * plain request, like `history`; the caller then rebuilds this device's copy.
   */
  deleteAccountData(session: SyncSession, tokens: AccessTokenSource): Promise<number> {
    return this.apiFor(session, tokens).deleteAllData()
  }

  /**
   * Deletes the whole account on the server, sign-in included. A plain
   * request, like `history`; the caller then signs out and clears this device.
   */
  deleteAccount(session: SyncSession, tokens: AccessTokenSource): Promise<number> {
    return this.apiFor(session, tokens).deleteAccount()
  }

  /** The data server's MCP address; `null` when it runs without MCP. */
  mcpResource(session: SyncSession, tokens: AccessTokenSource): Promise<string | null> {
    return this.apiFor(session, tokens).mcpResource()
  }

  /** Clears a protocol pause: for "the sync server was updated, try again". */
  clearPause(): void {
    this.paused = false
    this.platform.markers.setPausedFor(null)
  }

  // ---- transitions ----

  /**
   * What a first sign-in needs to know. Asks the API only when sync is not
   * already on. Sync still running for another account — its session was
   * refused in the background, and somebody else has just signed in — is
   * stopped first: it would otherwise go on uploading that account's queue
   * with the new account's token.
   */
  async prepare(session: SyncSession, tokens: AccessTokenSource): Promise<Prepared> {
    const api = this.apiFor(session, tokens)
    await this.lock.run(async () => {
      if (this.subject !== null && this.subject !== session.subject) {
        await this.halt()
        const owner = this.subject
        this.subject = null
        this.api = null
        // Not "off": the triggers and queue are still that account's, and
        // the user is about to be asked what becomes of them.
        await this.publishSwitched(owner)
      }
    })
    const alreadyEnabled = await triggersInstalled(this.db)
    const localRows = await localRowCount(this.db)
    const switchedFrom = this.switchedFrom(alreadyEnabled, session)
    if (alreadyEnabled) return { alreadyEnabled, localRows, serverHasData: false, switchedFrom }
    const status = await api.status()
    return { alreadyEnabled, localRows, serverHasData: status.hasData, switchedFrom }
  }

  /**
   * Turns sync on after a first sign-in, treating the local rows as `choice`
   * says, and connects.
   *
   * - `connect` only when sync is already on or there is nothing local to
   *   decide about; installs the triggers without a back-fill.
   * - `upload` installs the triggers and queues every local row, in one
   *   transaction. Refused once sync is on: a second back-fill would queue
   *   everything again. Changes a sign-out kept in the not-saved list
   *   (code `0`) whose rows it queues are dismissed there.
   * - `discard` wipes the synced tables — with no triggers, so the wipe
   *   uploads nothing — then installs them. When triggers are still there
   *   (another account's sync, never signed out), that sign-out happens
   *   first: its waiting changes are kept in the not-saved list.
   */
  enable(session: SyncSession, tokens: AccessTokenSource, choice: FirstRunChoice): Promise<void> {
    const api = this.apiFor(session, tokens)
    return this.lock.run(async () => {
      if (choice !== 'discard') {
        const owner = this.switchedFrom(await triggersInstalled(this.db), session)
        if (owner !== null) {
          throw new Error(
            `${SWITCHED}: sync on this device belongs to ${owner}; keep the server's copy or cancel`,
          )
        }
      }
      if (choice === 'connect') {
        await this.db.writeTransaction((tx) => this.connectOnly(tx))
      } else if (choice === 'upload') {
        await this.db.writeTransaction(async (tx) => {
          if (await triggersInstalled(tx)) throw new Error('sync is already on for this device')
          // The account numbers the uploaded tasks itself.
          await forgetTaskNumbers(tx)
          await installTriggers(tx, this.platform.columns)
          await queueBackfill(tx, this.platform.columns)
          await dismissBackfilled(tx, SIGNED_OUT_REASON)
        })
      } else {
        // Whatever still runs belongs to the rows about to go.
        await this.halt()
        const signedOutFirst = await this.db.writeTransaction((tx) => this.discardLocal(tx))
        if (signedOutFirst) this.platform.markers.setNeedsResync(false)
      }
      this.platform.markers.setEnabledFor(session.subject)
      this.subject = session.subject
      await this.start(api)
    })
  }

  /**
   * At launch: when signed in, sync was on, and the API takes this build's
   * protocol, reinstall the triggers and connect. Resolves to whether it
   * connected. A tab paused for this build's protocol asks the server first
   * (`GET /sync/status`), and the pause ends once the server takes it again.
   *
   * Reinstalling is not redundant: the core bakes a table's column list into
   * its triggers, so after an update that syncs a new column the old
   * triggers would neither upload nor diff it.
   */
  resume(session: SyncSession | null, tokens: AccessTokenSource): Promise<boolean> {
    return this.lock.run(async () => {
      if (!session) return false
      if (!(await triggersInstalled(this.db))) return false
      const owner = this.platform.markers.enabledFor()
      if (owner === null) {
        // From before the marker: no switch was ever recorded here.
        this.platform.markers.setEnabledFor(session.subject)
      } else if (owner !== session.subject) {
        // Another account's triggers and queue: connecting would upload them
        // with this account's token. The user decides.
        await this.publishSwitched(owner)
        return false
      }
      if (this.platform.markers.needsResync()) {
        // Keep the API so the resync can connect, but do not connect now.
        this.api = this.apiFor(session, tokens)
        await this.publishStuck(`${NEEDS_RESYNC}: ${REBUILT_BUT_SYNCED}`)
        return false
      }
      const api = this.apiFor(session, tokens)
      if (this.paused) {
        // The server may have learnt to take this build again: then the
        // pause ends by itself, with no update.
        if (!(await serverTakesThisBuild(api))) {
          await this.publishIdle()
          return false
        }
        this.clearPause()
      }
      this.subject = session.subject
      try {
        await this.db.writeTransaction((tx) => installTriggers(tx, this.platform.columns))
        await this.start(api)
      } catch (err) {
        // Sync is meant to be on: saying "off" would hide that it is not.
        const message = err instanceof Error ? err.message : String(err)
        await this.publishStuck(`sync could not start: ${message}`)
        throw err
      }
      return true
    })
  }

  /**
   * Sign-out: disconnect, remove the triggers and forget the server's state.
   * Rows stay, without their task numbers: those are the account's.
   */
  disable(force: boolean): Promise<void> {
    return this.lock.run(async () => {
      await this.refusePending(force)
      const wasConnected = this.connected
      await this.halt()
      const outcome = await this.afterHalt(wasConnected, async (tx) => {
        const kept = await keepPending(tx, this.platform.columns, force, SIGNED_OUT_REASON)
        if ('pending' in kept) return kept.pending
        await removeTriggers(tx)
        await clearServerState(tx)
        await forgetTaskNumbers(tx)
        return null
      })
      if (outcome !== null) {
        // A change arrived between the check and the disconnect.
        await this.restart(wasConnected)
        throw new PendingError(outcome)
      }
      this.api = null
      this.subject = null
      this.platform.markers.setEnabledFor(null)
      // The server's state was just cleared, so whatever a previous rebuild
      // left unresolved is resolved too.
      this.platform.markers.setNeedsResync(false)
      await this.publishIdle()
    })
  }

  /**
   * Resync from the server: forget its state, keep the triggers and the
   * rows, connect again.
   *
   * Forced, an insert still waiting is queued again as a back-fill `PUT` of
   * the row as it is now; edits and deletes of rows the server has are kept
   * in the not-saved list — the server's copy replaces them.
   */
  reset(force: boolean): Promise<void> {
    return this.lock.run(async () => {
      const api = this.api
      if (!api) throw new Error('sync is not on')
      await this.refusePending(force)
      const wasConnected = this.connected
      await this.halt()
      const outcome = await this.afterHalt(wasConnected, async (tx) => {
        const entries = await pendingEntries(tx)
        if (entries.length > 0 && !force) return entries.length
        const { inserts, edits } = splitForResync(entries)
        const kept = edits.map((entry) => ({ entry, code: NOT_SENT, reason: RESYNC_REASON }))
        const columns = this.platform.columns
        for (const entry of await insertsWhoseRowIsGone(tx, columns, entries, inserts)) {
          kept.push({ entry, code: NOT_SENT, reason: LOST_INSERT_REASON })
        }
        await recordRejections(tx, columns, kept)
        await clearServerState(tx)
        await queueBackfillRows(tx, columns, inserts)
        return null
      })
      if (outcome !== null) {
        await this.restart(wasConnected)
        throw new PendingError(outcome)
      }
      await this.start(api)
      // PowerSync's state is clear now: a failed rebuild is recovered.
      this.platform.markers.setNeedsResync(false)
    })
  }

  /**
   * Rebuild the database — and, when sync is on, forget the server's state
   * too, or the empty database would believe it is fully synced and never
   * download again. Waiting changes follow the sign-out rule; forced, they
   * are kept as rejections, with the rows as they were before the drop.
   */
  rebuild(force: boolean): Promise<void> {
    return this.lock.run(async () => {
      const wasConnected = this.connected
      const syncing = await triggersInstalled(this.db)
      if (syncing) await this.refusePending(force)
      // Disconnected first, so a checkpoint or upload in flight cannot land
      // in the middle of the drop.
      await this.halt()
      if (!syncing) {
        await this.db.writeTransaction((tx) => this.platform.rebuildTables(tx))
        await this.publishIdle()
        return
      }
      type Rebuilt = { done: true } | { pending: number } | { needsResync: string }
      const outcome: Rebuilt = await this.afterHalt(wasConnected, async (tx): Promise<Rebuilt> => {
        const entries = await pendingEntries(tx)
        if (entries.length > 0 && !force) return { pending: entries.length }
        // Taken now: the rows and `sync_rejections` are about to go.
        const kept = []
        for (const entry of entries) {
          kept.push({
            entry,
            code: NOT_SENT,
            reason: REBUILD_REASON,
            localRow: await snapshotRow(tx, this.platform.columns, entry.table, entry.id),
          })
        }
        await this.platform.rebuildTables(tx)
        // Dropping the tables dropped their triggers too; sync stays on.
        await installTriggers(tx, this.platform.columns)
        await recordWithSnapshots(tx, kept)
        await clearServerState(tx)
        return { done: true }
      }).catch((err): Rebuilt => ({
        needsResync: err instanceof Error ? err.message : String(err),
      }))
      if ('done' in outcome) {
        // As after a resync: a resync an earlier rebuild left needed is not
        // needed any more, and sync, held off for it, may connect again.
        const neededResync = this.platform.markers.needsResync()
        this.platform.markers.setNeedsResync(false)
        await this.restart(wasConnected || neededResync)
        return
      }
      if ('pending' in outcome) {
        await this.restart(wasConnected)
        throw new PendingError(outcome.pending)
      }
      // One write transaction holds the drop, the copies and the clear, so a
      // failure rolled all of it back: nothing was lost, and sync can go on.
      await this.restart(wasConnected)
      throw new Error(outcome.needsResync)
    })
  }

  /**
   * Another tab of this browser takes over syncing the database all tabs
   * share. On a phone PowerSync syncs from one tab at a time, and a second
   * tab's connect waits, without end, for the first to let go.
   *
   * The disconnect goes first, outside the transition lock: a connect still
   * waiting for the other tab holds that lock, and only the disconnect
   * releases it.
   */
  standBy(): Promise<void> {
    this.standby = true
    this.connected = false
    this.stopWatching()
    void this.db.disconnect().catch(() => undefined)
    return this.lock.run(async () => {
      if (!this.standby) return
      await this.halt()
      await this.publishElsewhere()
    })
  }

  /** This tab syncs again, if sync is on here and it stood by for another. */
  takeOver(): Promise<void> {
    return this.lock.run(async () => {
      if (!this.standby) return
      this.standby = false
      if (this.api && this.subject !== null) await this.start(this.api)
      else await this.publishIdle()
    })
  }

  // ---- internals ----

  private apiFor(session: SyncSession, tokens: AccessTokenSource): SyncApi {
    return new SyncApi({
      base: session.apiUrl,
      tokens,
      deviceId: this.platform.deviceId,
      fetch: this.platform.fetch,
    })
  }

  /** The account sync belongs to here, if it is on and that is not `session`'s. */
  private switchedFrom(enabled: boolean, session: SyncSession): string | null {
    const owner = this.platform.markers.enabledFor()
    return enabled && owner !== null && owner !== session.subject ? owner : null
  }

  /** `connect`'s part of the database work. */
  private async connectOnly(tx: SyncSql): Promise<void> {
    if (await triggersInstalled(tx)) return
    const local = await localRowCount(tx)
    if (local > 0) {
      throw new Error(
        `this device holds ${local} rows the account does not have yet; ` +
          'choose whether to upload or discard them first',
      )
    }
    await installTriggers(tx, this.platform.columns)
  }

  /** `discard`'s part. Resolves to whether it had to sign the previous sync out first. */
  private async discardLocal(tx: SyncSql): Promise<boolean> {
    const stillOn = await triggersInstalled(tx)
    if (stillOn) {
      const kept = await keepPending(tx, this.platform.columns, true, SIGNED_OUT_REASON)
      if ('pending' in kept) throw new Error(`${kept.pending} changes could not be kept`)
      await removeTriggers(tx)
      await clearServerState(tx)
    }
    await wipeData(tx, false)
    await installTriggers(tx, this.platform.columns)
    return stillOn
  }

  /** The quick check before disconnecting, so the common refusal does not
   *  interrupt a running sync. Checked again inside the write that clears. */
  private async refusePending(force: boolean): Promise<void> {
    if (force) return
    const { pending } = await counts(this.db)
    if (pending > 0) throw new PendingError(pending)
  }

  /** Runs `fn` in a write transaction after `halt`. If it fails, sync is
   *  connected again first, so a device whose triggers are still there does
   *  not silently stop syncing. */
  private async afterHalt<T>(wasConnected: boolean, fn: (tx: SyncSql) => Promise<T>): Promise<T> {
    try {
      return await this.db.writeTransaction((tx) => fn(tx))
    } catch (err) {
      await this.restart(wasConnected).catch(() => undefined)
      throw err
    }
  }

  /** Connects through `api` and starts the watcher — unless the API has
   *  refused this build's protocol, in which case it only says so. */
  private async start(api: SyncApi): Promise<void> {
    this.stopWatching()
    this.api = api
    if (this.paused) {
      this.connected = false
      await this.publishIdle()
      return
    }
    if (this.standby) {
      this.connected = false
      await this.publishElsewhere()
      return
    }
    this.connected = true
    // Watching first: a connect can wait a long time — for another tab's
    // sync to let go — and the status must say "syncing" meanwhile, not "off".
    this.watch()
    try {
      await this.db.connect(this.connector)
    } catch (err) {
      this.connected = false
      this.stopWatching()
      throw err
    }
  }

  /** Connects again with the API it last used, if it was connected. */
  private async restart(wasConnected: boolean): Promise<void> {
    if (wasConnected && this.api) await this.start(this.api)
  }

  /** Stops the watcher and disconnects. */
  private async halt(): Promise<void> {
    // Before the disconnect: whatever PowerSync retries must reach nothing.
    this.connected = false
    this.stopWatching()
    await this.db.disconnect()
  }

  /** The API refused this build's protocol (`426`): remember it and stop. */
  private pause(protocol: number): void {
    this.paused = true
    this.connected = false
    this.platform.markers.setPausedFor(protocol)
    this.stopWatching()
    void this.db.disconnect().then(() => this.publishIdle())
  }

  private publish(view: SyncStatusView): void {
    if (JSON.stringify(view) === JSON.stringify(this.latest)) return
    this.latest = view
    this.platform.events.status(view)
  }

  private async countsOrZero() {
    try {
      return await counts(this.db)
    } catch {
      return { pending: 0, rejections: 0 }
    }
  }

  private async publishIdle(): Promise<void> {
    const { pending, rejections } = await this.countsOrZero()
    this.publish(statusView(IDLE_SNAPSHOT, pending, rejections, this.paused, null))
  }

  private async publishStuck(message: string): Promise<void> {
    const { pending, rejections } = await this.countsOrZero()
    this.publish({
      ...statusView(IDLE_SNAPSHOT, pending, rejections, false, null),
      state: 'stuck',
      message,
    })
  }

  private async publishElsewhere(): Promise<void> {
    const { pending, rejections } = await this.countsOrZero()
    this.publish({
      ...statusView(IDLE_SNAPSHOT, pending, rejections, false, null),
      state: 'elsewhere',
    })
  }

  private async publishSwitched(owner: string): Promise<void> {
    const { pending, rejections } = await this.countsOrZero()
    this.publish({
      ...statusView(IDLE_SNAPSHOT, pending, rejections, false, null),
      state: 'switched',
      message: owner,
    })
  }

  private stopWatching(): void {
    this.stopWatcher?.()
    this.stopWatcher = null
    this.details = null
  }

  /** While connected: every status change, every write to the queue or the
   *  rejection log, and a periodic tick become a view; changed views and
   *  newly applied downloads are published. */
  private watch(): void {
    const tracker = new StatusTracker(lastSyncedAt(this.db.currentStatus))
    const since = new ErrorSince()
    let current = this.db.currentStatus
    let stopped = false
    const evaluate = async () => {
      if (stopped) return
      const { pending, rejections } = await this.countsOrZero()
      if (stopped) return
      const { view, applied } = tracker.step(
        snapshotOf(current),
        pending,
        rejections,
        this.paused,
        this.now(),
      )
      this.details = since.step(tracker.shown(), this.isoNow())
      this.publish(view)
      if (applied) this.platform.events.applied()
    }
    const unlistenStatus = this.db.registerListener({
      statusChanged: (status: SyncStatus) => {
        current = status
        void evaluate()
      },
    })
    const unlistenTables = this.db.onChangeWithCallback(
      { onChange: () => void evaluate() },
      { tables: ['ps_crud', 'sync_rejections'] },
    )
    const tick = setInterval(() => void evaluate(), TICK_MS)
    void evaluate()
    this.stopWatcher = () => {
      stopped = true
      unlistenStatus()
      unlistenTables()
      clearInterval(tick)
    }
  }
}

function lastSyncedAt(status: SyncStatus): string | null {
  return status.lastSyncedAt ? status.lastSyncedAt.toISOString() : null
}

/** PowerSync's status, as the view is computed from it. */
export function snapshotOf(status: SyncStatus): StatusSnapshot {
  const flow = status.dataFlowStatus
  return {
    active: true,
    connected: status.connected,
    downloading: flow.downloading ?? false,
    uploading: flow.uploading ?? false,
    downloadError: flow.downloadError ? classifyError(flow.downloadError) : null,
    uploadError: flow.uploadError ? classifyError(flow.uploadError) : null,
    lastSyncedAt: lastSyncedAt(status),
  }
}

/** Whether the server says it takes this build's protocol again. Unreachable,
 *  or too old to say: no, and the pause stays. */
async function serverTakesThisBuild(api: SyncApi): Promise<boolean> {
  try {
    return takesProtocol(await api.status(), PROTOCOL)
  } catch {
    return false
  }
}
