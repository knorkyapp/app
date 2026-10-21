import type { SyncDiagnostics } from './diagnostics'
import type { SyncStatusView } from './status'
import type { SyncLogEntry } from './syncLog'

/**
 * The text "Copy diagnostics" puts on the clipboard, for a bug report: the
 * status, the details and the log, as JSON. It leaves out what the user
 * wrote — the waiting changes' contents — and the account's sign-in id; it
 * never held a token. What stays: which tables and rows wait, and every
 * message and time.
 */
export function diagnosticReport(
  status: SyncStatusView | null,
  details: SyncDiagnostics | null,
  events: readonly SyncLogEntry[],
  generatedAt: string,
): string {
  const shared = details && {
    ...details,
    subject: details.subject === null ? null : 'set',
    enabledFor: details.enabledFor === null ? null : 'set',
    queue: {
      total: details.queue.total,
      entries: details.queue.entries.map((e) => ({
        id: e.id,
        txId: e.txId,
        op: e.op,
        table: e.table,
        rowId: e.rowId,
      })),
    },
  }
  return JSON.stringify({ generatedAt, status, details: shared, events }, null, 2)
}
