/**
 * The two error shapes the sync commands agree on with the frontend
 * (`src-tauri/src/sync/controller.rs`).
 */

/** How `sync_disable`, `sync_reset` and `rebuild_database` refuse while
 *  changes are still waiting to upload: `PENDING:<n>`. */
const PENDING_PREFIX = 'PENDING:'

/** How a status or error message that needs "Resync from the server" starts
 *  (`controller::NEEDS_RESYNC`). */
export const NEEDS_RESYNC_PREFIX = 'RESYNC_NEEDED'

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** The number of waiting changes in a `PENDING:<n>` refusal, or null for any
 *  other error. */
export function pendingCount(e: unknown): number | null {
  const message = messageOf(e)
  if (!message.startsWith(PENDING_PREFIX)) return null
  const n = Number.parseInt(message.slice(PENDING_PREFIX.length), 10)
  return Number.isFinite(n) ? n : null
}

/** Whether a status message (or error) says only a resync can help. */
export function needsResync(message: unknown): boolean {
  return messageOf(message).startsWith(NEEDS_RESYNC_PREFIX)
}
