/**
 * The sync API, as the connector calls it: a PowerSync token, the account's
 * status, the upload, and a row's change history. Pure request and response;
 * nothing here touches the local database. The wire format is version 1 of
 * the upload protocol ("Upload protocol" in docs/sync.md). Signing the
 * requests in, and sorting failures, is `ApiClient`'s.
 */

import { ApiClient, ApiError, excerpt, parse, type AccessTokenSource } from './apiClient'

export { ApiError, type AccessTokenSource, type ApiErrorKind } from './apiClient'

/** What `DELETE /sync/data` requires in its body; the server's own constant. */
const DELETE_ALL_CONFIRM = 'delete all my data'

/** What `DELETE /account` requires in its body; the server's own constant. */
const DELETE_ACCOUNT_CONFIRM = 'delete my account'

/** The upload protocol this build speaks. Any other is answered `426`. */
export const PROTOCOL = 17

/** The upload's own limit: the API gives `POST /sync/upload` 120 s. */
const UPLOAD_TIMEOUT_MS = 120_000

/** One queued change, as `POST /sync/upload` takes it. */
export interface UploadOp {
  /** The `ps_crud` id. The API dedupes on it. */
  opId: number
  op: 'PUT' | 'PATCH' | 'DELETE'
  table: string
  id: string
  /** `null` for a delete. */
  data: Record<string, unknown> | null
  /** `null`, `"backfill"` or `"restore"`. */
  metadata: string | null
}

/** The API's answer for one op, in the order the ops were sent. */
export type OpResult =
  | { status: 'applied' }
  | { status: 'ignored'; reason: string }
  | { status: 'rejected'; code: number; reason: string }

export interface AccountStatus {
  hasData: boolean
  rows: number
  /** The oldest and newest upload protocol the server takes; missing from a
   *  server older than the range. */
  minProtocol?: number
  protocol?: number
}

/** Whether a server answering `status` takes uploads in `protocol`. One that
 *  names no range takes only its own, which is not known: no. */
export function takesProtocol(status: AccountStatus, protocol: number): boolean {
  const { minProtocol: min, protocol: max } = status
  return min !== undefined && max !== undefined && min <= protocol && protocol <= max
}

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

export interface SyncApiOptions {
  base: string
  tokens: AccessTokenSource
  /** The value this device writes into `owner_device_id`. */
  deviceId: string
  /** Injectable for tests. */
  fetch?: typeof fetch
}

export class SyncApi {
  private readonly client: ApiClient

  constructor(private readonly options: SyncApiOptions) {
    if (options.deviceId.trim() === '') {
      // The API answers every upload without one with `400`, so the queue
      // could never drain.
      throw new Error('sync needs this device’s id, and it is empty')
    }
    this.client = new ApiClient(options)
  }

  private send(path: string, init: RequestInit, timeoutMs?: number): Promise<string> {
    return this.client.send(path, init, timeoutMs)
  }

  /** The address every request goes to, as configured. */
  get base(): string {
    return this.options.base.replace(/\/+$/, '')
  }

  /** `GET /sync/token`: what PowerSync needs to open its stream. */
  async powersyncToken(): Promise<{ endpoint: string; token: string }> {
    const body = await this.send('/sync/token', { method: 'GET' })
    const parsed = parse<{ token?: unknown; endpoint?: unknown }>(body)
    if (typeof parsed.token !== 'string' || typeof parsed.endpoint !== 'string') {
      throw new ApiError('retryable', `unexpected answer: ${excerpt(body)}`)
    }
    return { endpoint: parsed.endpoint, token: parsed.token }
  }

  /** `GET /sync/status`: whether the account already holds data. */
  async status(): Promise<AccountStatus> {
    return parse<AccountStatus>(await this.send('/sync/status', { method: 'GET' }))
  }

  /**
   * `POST /sync/upload`: one result per op, in op order. A response with a
   * different number of results than ops is an error, never a guess at which
   * op a result belongs to.
   */
  async upload(clientId: string, ops: readonly UploadOp[]): Promise<OpResult[]> {
    const body = await this.send(
      '/sync/upload',
      {
        method: 'POST',
        headers: {
          'X-Sync-Protocol': String(PROTOCOL),
          'X-Sync-Device': this.options.deviceId.trim(),
          'X-Sync-Client': clientId,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ops }),
      },
      UPLOAD_TIMEOUT_MS,
    )
    const answer = parse<{ results?: unknown }>(body)
    if (!Array.isArray(answer.results) || answer.results.length !== ops.length) {
      throw new ApiError(
        'retryable',
        `the server answered ${Array.isArray(answer.results) ? answer.results.length : 'no'} results for ${ops.length} operations`,
      )
    }
    return answer.results as OpResult[]
  }

  /**
   * `DELETE /sync/data`: deletes all of the account's synced data on the
   * server — from every device. Resolves to the number of rows deleted.
   */
  async deleteAllData(): Promise<number> {
    const body = await this.send('/sync/data', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: DELETE_ALL_CONFIRM }),
    })
    return parse<{ deleted: number }>(body).deleted
  }

  /**
   * `DELETE /account`: deletes the whole account on the server — all its
   * data, its keys and its sign-in. Resolves to the number of synced rows
   * deleted.
   */
  async deleteAccount(): Promise<number> {
    const body = await this.send('/account', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: DELETE_ACCOUNT_CONFIRM }),
    })
    return parse<{ deleted: number }>(body).deleted
  }

  /** `GET /sync/history?table=…&rowId=…`, newest first. */
  async history(table: string, rowId: string): Promise<ChangeRecord[]> {
    const query = new URLSearchParams({ table, rowId })
    const body = await this.send(`/sync/history?${query}`, { method: 'GET' })
    return parse<{ changes: ChangeRecord[] }>(body).changes
  }

  /**
   * `GET /.well-known/oauth-protected-resource/mcp`: the MCP server's address,
   * exactly as the server announces it. `null` when the server answers `404`,
   * which it does with MCP switched off.
   */
  async mcpResource(): Promise<string | null> {
    let body: string
    try {
      body = await this.send('/.well-known/oauth-protected-resource/mcp', { method: 'GET' })
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'refused' && err.status === 404) return null
      throw err
    }
    const parsed = parse<{ resource?: unknown }>(body)
    if (typeof parsed.resource !== 'string') {
      throw new ApiError('retryable', `unexpected answer: ${excerpt(body)}`)
    }
    return parsed.resource
  }
}
