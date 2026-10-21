import type { ErrorKind, StatusSnapshot, SyncError } from './status'
import type { SyncSql } from './sql'

/**
 * What the sync details' expert mode shows: everything the controller knows
 * about sync on this device beyond the status view — the stream's own state,
 * each error with its kind and since when it shows, the markers, the
 * addresses and the upload queue itself. Never a token.
 *
 * The desktop answers the same shape from `src-tauri/src/sync/diagnostics.rs`.
 */

/** How many waiting changes the details list; the total is always counted. */
export const QUEUE_LIMIT = 100

export interface ErrorDetails {
  message: string
  kind: ErrorKind
  /** When an error on this side first showed, ISO 8601. Kept while the
   *  message changes, as long as some error shows. */
  since: string
}

/** PowerSync's stream, as the watcher last saw it. */
export interface StreamDetails {
  connected: boolean
  downloading: boolean
  uploading: boolean
  downloadError: ErrorDetails | null
  uploadError: ErrorDetails | null
  lastSyncedAt: string | null
  /** When the watcher looked, ISO 8601. */
  observedAt: string
}

/** The PowerSync service address the API last handed out, and when. */
export interface CredentialsSeen {
  endpoint: string
  fetchedAt: string
}

/** One waiting change in the upload queue (`ps_crud`). */
export interface QueueItem {
  id: number
  txId: number | null
  /** `PUT`, `PATCH` or `DELETE`. */
  op: string
  table: string
  rowId: string
  data: Record<string, unknown> | null
}

export interface QueueDetails {
  total: number
  /** The oldest `QUEUE_LIMIT` of them, oldest first. */
  entries: QueueItem[]
}

/**
 * Everything the expert mode shows. `stream` is null while sync is not
 * connected here; `transition` says a sign-in, sign-out or resync holds the
 * controller (desktop only: the web controller never makes a read wait).
 */
export interface SyncDiagnostics {
  platform: 'desktop' | 'web'
  transition: boolean
  connected: boolean | null
  subject: string | null
  paused: boolean
  pausedForProtocol: number | null
  protocol: number
  needsResync: boolean
  enabledFor: string | null
  deviceId: string
  apiUrl: string | null
  credentials: CredentialsSeen | null
  firstSyncPending: boolean
  stream: StreamDetails | null
  queue: QueueDetails
  /** The folder the desktop writes its log file to; null on the web. */
  logDir: string | null
  /** Web only: another tab of this browser syncs the shared database. */
  standby?: boolean
}

function since(
  error: SyncError | null,
  current: string | null,
  now: string,
): [ErrorDetails | null, string | null] {
  if (!error) return [null, null]
  const at = current ?? now
  return [{ message: error.message, kind: error.kind, since: at }, at]
}

/** Since when each side's error shows: the watcher's memory for `ErrorDetails.since`. */
export class ErrorSince {
  private download: string | null = null
  private upload: string | null = null

  /** The details for the snapshot a view was computed from, at `now`. */
  step(shown: StatusSnapshot, now: string): StreamDetails {
    const [downloadError, download] = since(shown.downloadError, this.download, now)
    const [uploadError, upload] = since(shown.uploadError, this.upload, now)
    this.download = download
    this.upload = upload
    return {
      connected: shown.connected,
      downloading: shown.downloading,
      uploading: shown.uploading,
      downloadError,
      uploadError,
      lastSyncedAt: shown.lastSyncedAt,
      observedAt: now,
    }
  }
}

function queueItem(id: number, txId: number | null, raw: string): QueueItem {
  let parsed: Record<string, unknown> = {}
  try {
    const value: unknown = JSON.parse(raw)
    if (value && typeof value === 'object') parsed = value as Record<string, unknown>
  } catch {
    // listed with what is known, never left out
  }
  const text = (key: string) => (typeof parsed[key] === 'string' ? (parsed[key] as string) : '?')
  const data = parsed.data
  return {
    id,
    txId,
    op: text('op'),
    table: text('type'),
    rowId: text('id'),
    data: data && typeof data === 'object' ? (data as Record<string, unknown>) : null,
  }
}

/** The upload queue: its size and its oldest entries. */
export async function queueDetails(db: SyncSql): Promise<QueueDetails> {
  const counted = await db.getAll<{ n: number }>('SELECT count(*) AS n FROM ps_crud')
  const rows = await db.getAll<{ id: number; tx_id: number | null; data: string }>(
    'SELECT id, tx_id, data FROM ps_crud ORDER BY id LIMIT ?',
    [QUEUE_LIMIT],
  )
  return {
    total: counted[0]?.n ?? 0,
    entries: rows.map((r) => queueItem(r.id, r.tx_id, r.data)),
  }
}
