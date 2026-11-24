import type { SyncStatusView, SyncState } from './status'

/**
 * The web app keeps the account's data in the browser, and opens on that
 * copy, which can be days old. Until its first sync of this launch is in, the
 * screens show "loading" rather than that old copy changing under the user's
 * eyes a few seconds later.
 */

/** The longest the screens wait for that sync, in ms; then the copy shows. */
export const CATCH_UP_LIMIT_MS = 10_000

/** The states in which the first sync can still arrive on its own: not yet
 *  started (no status, or "off" until the launch's resume runs), or under
 *  way. In any other, waiting is pointless: the status bar says why. */
const CAN_ARRIVE: ReadonlySet<SyncState> = new Set(['off', 'connecting', 'online'])

export type CatchUp = 'waiting' | 'caught-up' | 'cannot'

/**
 * Where the launch's catch-up stands, from the last status. `since` is when
 * it began (ms). Caught up once a sync completed after `since` and nothing
 * more is downloading.
 */
export function catchUpState(status: SyncStatusView | null, since: number): CatchUp {
  if (status === null) return 'waiting'
  if (!CAN_ARRIVE.has(status.state)) return 'cannot'
  const synced = status.lastSyncedAt === null ? NaN : Date.parse(status.lastSyncedAt)
  return synced >= since && !status.downloading ? 'caught-up' : 'waiting'
}
