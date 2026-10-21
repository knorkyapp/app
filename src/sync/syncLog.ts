import type { SyncState, SyncStatusView } from './status'

/**
 * What happened to sync since the app started, as the sync details list it:
 * built in the frontend from the status the platform publishes, so the
 * desktop and the web app tell the same story. Nothing here is stored.
 */

export type SyncLogKind =
  /** The status changed (`from` is absent for the first one seen). */
  | 'state'
  /** A new error, or another message for it. */
  | 'error'
  /** The error went away. */
  | 'errorCleared'
  /** Changes made here joined the upload queue. */
  | 'queued'
  /** Changes left the upload queue: uploaded, or kept as not saved. */
  | 'sent'
  /** The server refused changes. */
  | 'rejected'
  /** Another device's changes landed here. */
  | 'received'
  | 'resyncStarted'
  | 'resyncDone'
  | 'resyncFailed'

export interface SyncLogEntry {
  /** Unique within the session, for list keys. */
  id: number
  /** ISO 8601. */
  at: string
  kind: SyncLogKind
  state?: SyncState
  from?: SyncState
  /** How many changes, for the kinds that count. */
  count?: number
  message?: string
}

export type SyncLogEvent = Omit<SyncLogEntry, 'id' | 'at'>

/** The session keeps this many entries; older ones drop off. */
export const SYNC_LOG_LIMIT = 200

/** Counting entries of one kind this close together become one. */
export const MERGE_WINDOW_MS = 5_000

const COUNTED: readonly SyncLogKind[] = ['queued', 'sent', 'rejected', 'received']

/** The events between two published views; `prev` is null for the first. */
export function eventsBetween(prev: SyncStatusView | null, next: SyncStatusView): SyncLogEvent[] {
  if (!prev) {
    const first: SyncLogEvent[] = [{ kind: 'state', state: next.state }]
    if (next.message) first.push({ kind: 'error', message: next.message })
    return first
  }
  const events: SyncLogEvent[] = []
  if (next.state !== prev.state) events.push({ kind: 'state', from: prev.state, state: next.state })
  if (next.message !== prev.message) {
    if (next.message) events.push({ kind: 'error', message: next.message })
    else events.push({ kind: 'errorCleared' })
  }
  if (next.pending > prev.pending)
    events.push({ kind: 'queued', count: next.pending - prev.pending })
  if (next.pending < prev.pending) events.push({ kind: 'sent', count: prev.pending - next.pending })
  if (next.rejections > prev.rejections) {
    events.push({ kind: 'rejected', count: next.rejections - prev.rejections })
  }
  return events
}

/**
 * `log` with `event` added at `at` (ms): a counting event right after one of
 * its kind within `MERGE_WINDOW_MS` adds to it instead. Never changes `log`.
 */
export function appendEvent(
  log: readonly SyncLogEntry[],
  event: SyncLogEvent,
  at: number,
  id: number,
): SyncLogEntry[] {
  const last = log[log.length - 1]
  if (
    last &&
    last.kind === event.kind &&
    COUNTED.includes(event.kind) &&
    at - Date.parse(last.at) <= MERGE_WINDOW_MS
  ) {
    const merged = { ...last, count: (last.count ?? 1) + (event.count ?? 1) }
    return [...log.slice(0, -1), merged]
  }
  const entry: SyncLogEntry = { ...event, id, at: new Date(at).toISOString() }
  return [...log, entry].slice(-SYNC_LOG_LIMIT)
}
