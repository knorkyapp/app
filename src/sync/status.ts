import { APP_NAME } from '@/config/app'
import { ApiError } from './api'

/**
 * The sync status the UI shows, computed from PowerSync's status.
 *
 * Pure: everything here takes a `StatusSnapshot` and an explicit `now` (ms),
 * so every state is testable with a pinned clock. The controller feeds it.
 */

/** How long an error that retrying does not cure may last before the status
 *  says "stuck" and offers a resync. */
export const STUCK_AFTER_MS = 120_000

export type SyncState =
  /** Signed out, or signed in without sync turned on. */
  | 'off'
  | 'connecting'
  | 'online'
  /** The server cannot be reached. Changes are kept and upload later. */
  | 'offline'
  /** The server refused this build's protocol: update the app. */
  | 'paused'
  /** The sync server no longer accepts this sign-in. Only signing in again helps. */
  | 'signin'
  /** An error retrying does not cure has lasted `STUCK_AFTER_MS`. */
  | 'stuck'
  /** Sync here was turned on by another account; `message` names it. */
  | 'switched'
  /** Another tab of this browser syncs the database the tabs share. */
  | 'elsewhere'

/** What the status indicator shows. */
export interface SyncStatusView {
  state: SyncState
  uploading: boolean
  downloading: boolean
  /** The newest time the local data was in step with the server. */
  lastSyncedAt: string | null
  /** Changes waiting to upload. */
  pending: number
  /** Refused changes the user has not dismissed. */
  rejections: number
  message: string | null
}

/** What waiting does for an error. */
export type ErrorKind =
  /** Network, `5xx`, `429`: "offline", not "stuck", however long it lasts. */
  | 'transient'
  /** The sign-in was refused, after the one forced refresh: sign in again. */
  | 'signin'
  /** Anything else. Lasting `STUCK_AFTER_MS`, it is "stuck". */
  | 'persistent'

export interface SyncError {
  message: string
  kind: ErrorKind
}

/** Sorts an error PowerSync reports by what waiting does for it. */
export function classifyError(error: unknown): SyncError {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof ApiError) {
    const kind: ErrorKind =
      error.kind === 'retryable'
        ? 'transient'
        : error.kind === 'unauthorized'
          ? 'signin'
          : 'persistent'
    return { message, kind }
  }
  const status = (error as { status?: unknown } | null)?.status
  if (typeof status === 'number') {
    if (status === 401 || status === 403) return { message, kind: 'signin' }
    if (status >= 500 || status === 429) return { message, kind: 'transient' }
    return { message, kind: 'persistent' }
  }
  // `fetch` rejects with a TypeError when the request never got an answer,
  // and a timeout or abort is the same thing seen from here.
  const name = (error as { name?: unknown } | null)?.name
  if (error instanceof TypeError || name === 'AbortError' || name === 'TimeoutError') {
    return { message, kind: 'transient' }
  }
  return { message, kind: 'persistent' }
}

/** The parts of PowerSync's status the view is computed from. */
export interface StatusSnapshot {
  /** The controller has asked PowerSync to connect. */
  active: boolean
  connected: boolean
  downloading: boolean
  uploading: boolean
  downloadError: SyncError | null
  /** Set on its own while uploads are wedged: the stream then still looks
   *  connected and healthy (see "Rejected changes" in docs/sync.md). */
  uploadError: SyncError | null
  lastSyncedAt: string | null
}

export const IDLE_SNAPSHOT: StatusSnapshot = {
  active: false,
  connected: false,
  downloading: false,
  uploading: false,
  downloadError: null,
  uploadError: null,
  lastSyncedAt: null,
}

const SIGN_IN_MESSAGE = 'sign out and sign in again to keep syncing'
const PAUSED_MESSAGE =
  `this version of ${APP_NAME} and the sync server don't match — update ${APP_NAME}, ` +
  'or ask whoever runs the server to update it'

/**
 * The status the UI shows. `persistentErrorForMs` is how long an error
 * retrying does not cure has been showing (see `ErrorClock`).
 *
 * Precedence: paused, off, sign in, stuck, online, offline, connecting.
 */
export function statusView(
  s: StatusSnapshot,
  pending: number,
  rejections: number,
  paused: boolean,
  persistentErrorForMs: number | null,
): SyncStatusView {
  const signIn = [s.downloadError, s.uploadError].some((e) => e?.kind === 'signin')
  const stuck = persistentErrorForMs !== null && persistentErrorForMs >= STUCK_AFTER_MS
  const state: SyncState = paused
    ? 'paused'
    : !s.active
      ? 'off'
      : signIn
        ? 'signin'
        : stuck
          ? 'stuck'
          : s.connected
            ? 'online'
            : s.downloadError
              ? 'offline'
              : 'connecting'
  const message =
    state === 'paused'
      ? PAUSED_MESSAGE
      : state === 'off'
        ? null
        : state === 'signin'
          ? SIGN_IN_MESSAGE
          : ((s.downloadError ?? s.uploadError)?.message ?? null)
  return {
    state,
    uploading: s.active && s.uploading,
    downloading: s.active && s.downloading,
    lastSyncedAt: s.lastSyncedAt,
    pending,
    rejections,
    message,
  }
}

export const offView = (): SyncStatusView => statusView(IDLE_SNAPSHOT, 0, 0, false, null)

/**
 * When each kind of persistent error first appeared, so "stuck" can wait for
 * `STUCK_AFTER_MS`.
 *
 * Downloads: a transient error, or none, resets the clock.
 *
 * Uploads cannot be judged by `uploadError` alone: PowerSync starts every
 * status update with the upload state reset and marks each retry as
 * uploading, so a wedged queue shows its error only between attempts. For
 * uploads the clock resets only on progress — the queue shrinking, or empty —
 * or on a transient error (offline is not stuck).
 */
export class ErrorClock {
  private download: number | null = null
  private upload: number | null = null
  /** The persistent upload error that started `upload`, shown while the SDK
   *  is between two attempts. */
  private uploadError: SyncError | null = null
  private lastPending: number | null = null

  /** How long the older of the two persistent errors has been showing. */
  observe(s: StatusSnapshot, pending: number, now: number): number | null {
    let download: number | null = null
    if (s.downloadError && s.downloadError.kind !== 'transient') {
      this.download ??= now
      download = now - this.download
    } else {
      this.download = null
    }
    const upload = this.observeUpload(s.uploadError, pending, now)
    if (download === null) return upload
    if (upload === null) return download
    return Math.max(download, upload)
  }

  private observeUpload(error: SyncError | null, pending: number, now: number): number | null {
    const progressed = pending === 0 || (this.lastPending !== null && pending < this.lastPending)
    this.lastPending = pending
    if (progressed) this.upload = null
    if (error?.kind === 'transient') {
      this.upload = null
    } else if (error) {
      this.upload ??= now
      this.uploadError = error
    }
    if (this.upload === null) this.uploadError = null
    return this.upload === null ? null : now - this.upload
  }

  /** The upload error the clock is counting, while the SDK shows none. */
  wedgedUpload(): SyncError | null {
    return this.uploadError
  }
}

/** The watcher's memory between two status updates. */
export class StatusTracker {
  private readonly errors = new ErrorClock()
  /** The snapshot the last view was computed from, the wedged upload error
   *  included: what the sync details show. */
  private last: StatusSnapshot = IDLE_SNAPSHOT

  /** Starts from what the database already reports, so a relaunch does not
   *  announce the last sync as news. */
  constructor(private lastSyncedAt: string | null) {}

  /** The view for `s`, and whether new changes have been applied since the last step. */
  step(
    s: StatusSnapshot,
    pending: number,
    rejections: number,
    paused: boolean,
    now: number,
  ): { view: SyncStatusView; applied: boolean } {
    const age = this.errors.observe(s, pending, now)
    const wedged = this.errors.wedgedUpload()
    // Between two attempts: keep saying what is wrong.
    const shown = s.uploadError === null && wedged ? { ...s, uploadError: wedged } : s
    this.last = shown
    const view = statusView(shown, pending, rejections, paused, age)
    const applied = s.lastSyncedAt !== null && s.lastSyncedAt !== this.lastSyncedAt
    if (applied) this.lastSyncedAt = s.lastSyncedAt
    return { view, applied }
  }

  /** The snapshot the last view was computed from. */
  shown(): StatusSnapshot {
    return this.last
  }
}
