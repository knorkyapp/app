import type {
  AbstractPowerSyncDatabase,
  CrudEntry,
  PowerSyncBackendConnector,
  PowerSyncCredentials,
} from '@powersync/common'
import { ApiError, PROTOCOL, type SyncApi, type UploadOp } from './api'
import { recordRejections, withdrawConflicts, type Refusal } from './rejections'
import type { TableColumns } from './tables'

/**
 * The PowerSync connector: where PowerSync gets its credentials, and how the
 * upload queue reaches the sync API.
 *
 * `uploadData` takes one local transaction off the queue, sends it in chunks
 * of at most `MAX_OPS`, and completes it only once **every** chunk has a
 * per-operation answer:
 *
 * - A retryable failure (network, `5xx`, `429`, a `401` that survived its one
 *   refresh) throws with nothing completed; PowerSync calls again later and
 *   every chunk is sent again. That is safe: the API dedupes on
 *   `(client, opId)`.
 * - A request refused as too large (`413`) is split until it fits; a single
 *   op that still does not fit is refused on its own. Any other refusal of
 *   the request as a whole (a `400`) is this client's defect: throw, nothing
 *   completed.
 * - `426` pauses sync for this protocol version (`onPaused`), then throws.
 * - A permanently refused operation is recorded in `sync_rejections` — with
 *   a snapshot of its local row — **before** the transaction is completed.
 *   Completing lets the next checkpoint revert the refused change locally;
 *   after that the snapshot could no longer be taken.
 */

/** The most operations one upload request carries — the API's own limit. */
export const MAX_OPS = 500

/**
 * The most bytes one request's body carries. The API allows 4 MiB, but a
 * request close to it can fail on some networks as a connection reset rather
 * than a clean `413` — a retryable error the size-based split never sees —
 * so splitting by size before sending keeps every request well inside it.
 */
const MAX_CHUNK_BYTES = 1024 * 1024

export interface ConnectorOptions {
  /** What the connector talks through; `null` while sync is off on this device. */
  api: () => SyncApi | null
  /** The synced tables' columns, for the rejection snapshots. */
  columns: TableColumns
  /** Called with the protocol version the API refused (`426`). */
  onPaused: (protocol: number) => void
  /** Called with the service address of each credentials fetch, for the sync details. */
  onCredentials?: (endpoint: string) => void
}

export function toUploadOp(entry: CrudEntry): UploadOp {
  return {
    opId: entry.clientId,
    op: entry.op as UploadOp['op'],
    table: entry.table,
    id: entry.id,
    data: entry.op === 'DELETE' ? null : (entry.opData ?? null),
    metadata: entry.metadata ?? null,
  }
}

const serializedLength = (ops: readonly UploadOp[]) => JSON.stringify(ops).length

/** One refused operation: its index in the transaction, code and reason. */
type IndexedRefusal = { index: number; code: number; reason: string }

/**
 * Sends every chunk and collects the refusals. Throws when any chunk could not
 * be answered, in which case nothing may be completed.
 */
export async function sendAll(
  api: SyncApi,
  clientId: string,
  ops: readonly UploadOp[],
  onPaused: (protocol: number) => void,
): Promise<IndexedRefusal[]> {
  // [offset, length] of each request still to send, in op order.
  const pending: Array<[number, number]> = []
  for (let offset = 0; offset < ops.length; offset += MAX_OPS) {
    pending.push([offset, Math.min(MAX_OPS, ops.length - offset)])
  }
  const refused: IndexedRefusal[] = []
  while (pending.length > 0) {
    const [offset, len] = pending.shift()!
    const chunk = ops.slice(offset, offset + len)
    const split = () => {
      const half = Math.floor(len / 2)
      pending.unshift([offset, half], [offset + half, len - half])
    }
    if (len > 1 && serializedLength(chunk) > MAX_CHUNK_BYTES) {
      split()
      continue
    }
    try {
      const results = await api.upload(clientId, chunk)
      results.forEach((result, i) => {
        if (result.status === 'rejected') {
          refused.push({ index: offset + i, code: result.code, reason: result.reason ?? '' })
        }
      })
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'refused' && err.status === 413) {
        if (len > 1) {
          split()
          continue
        }
        refused.push({ index: offset, code: 413, reason: `too large to upload: ${err.message}` })
        continue
      }
      if (err instanceof ApiError && err.kind === 'upgrade-required') onPaused(PROTOCOL)
      // Retryable, unauthorized, and every other refusal of the request as a
      // whole: keep the user's edits, and let the error show.
      throw err
    }
  }
  return refused
}

export class SyncConnector implements PowerSyncBackendConnector {
  constructor(private readonly options: ConnectorOptions) {}

  private currentApi(): SyncApi {
    const api = this.options.api()
    // Refused before anything is read: nothing is sent or completed.
    if (!api) throw new Error('sync is off on this device')
    return api
  }

  async fetchCredentials(): Promise<PowerSyncCredentials> {
    const credentials = await this.currentApi().powersyncToken()
    this.options.onCredentials?.(credentials.endpoint)
    return credentials
  }

  async uploadData(database: AbstractPowerSyncDatabase): Promise<void> {
    const api = this.currentApi()
    const tx = await database.getNextCrudTransaction()
    if (!tx) return
    const { client_id: clientId } = await database.get<{ client_id: string }>(
      'SELECT powersync_client_id() AS client_id',
    )
    const ops = tx.crud.map(toUploadOp)
    const refused = await sendAll(api, clientId, ops, this.options.onPaused)
    if (refused.length > 0) {
      const refusals: Refusal[] = refused.map((r) => ({
        entry: tx.crud[r.index],
        code: r.code,
        reason: r.reason,
      }))
      // Before `complete()`: see the comment at the top.
      await database.writeTransaction(async (wtx) => {
        await recordRejections(wtx, this.options.columns, refusals)
        await withdrawConflicts(wtx, this.options.columns, refusals)
      })
    }
    await tx.complete()
  }
}
