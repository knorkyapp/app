/**
 * The sync API, as the connector calls it: a PowerSync token, the account's
 * status, the upload, and a row's change history. Pure request and response;
 * nothing here touches the local database. The wire format is version 1 of
 * the upload protocol ("Upload protocol" in docs/sync.md).
 *
 * Every call sends the current access token; a `401` earns exactly one forced
 * refresh (naming the token that was refused, so two callers hitting the same
 * stale token refresh once between them) and one retry. A failure comes back
 * as an `ApiError` sorted by what the caller should *do*.
 */

/** The upload protocol this build speaks. Any other is answered `426`. */
export const PROTOCOL = 1

/** How much of an unexpected response body goes into an error message. */
const BODY_EXCERPT = 200
/** How long any request may take, but the upload. */
const REQUEST_TIMEOUT_MS = 30_000
/** The upload's own limit: the API gives `POST /sync/upload` 120 s. */
const UPLOAD_TIMEOUT_MS = 120_000

export type ApiErrorKind =
  /** Network failure, `5xx`, `429`, or an answer that made no sense. Try again later. */
  | 'retryable'
  /** Still `401` after a forced refresh, or no token to be had: sign in again. */
  | 'unauthorized'
  /** `426`: this build's protocol is no longer accepted. */
  | 'upgrade-required'
  /** Any other `4xx`: the server refused this request as such. */
  | 'refused'

export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/** Where access tokens come from; the platform's sign-in provides it. */
export interface AccessTokenSource {
  /**
   * The current access token. `force` refreshes it first; `rejected` names
   * the token the server just refused, so concurrent callers refresh once.
   * Throws `ApiError('unauthorized')` when the user must sign in again, and
   * `ApiError('retryable')` when the sign-in server could not be reached.
   */
  accessToken(force: boolean, rejected?: string): Promise<string>
}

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
  private readonly base: string
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: SyncApiOptions) {
    if (options.deviceId.trim() === '') {
      // The API answers every upload without one with `400`, so the queue
      // could never drain.
      throw new Error('sync needs this device’s id, and it is empty')
    }
    this.base = options.base.replace(/\/+$/, '')
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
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

  /** `GET /sync/history?table=…&rowId=…`, newest first. */
  async history(table: string, rowId: string): Promise<ChangeRecord[]> {
    const query = new URLSearchParams({ table, rowId })
    const body = await this.send(`/sync/history?${query}`, { method: 'GET' })
    return parse<{ changes: ChangeRecord[] }>(body).changes
  }

  /**
   * Sends the request with a bearer token; on `401`, forces one refresh of
   * that very token and sends it once more. The body of a `2xx` answer, or
   * the error the status means.
   */
  private async send(
    path: string,
    init: RequestInit,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<string> {
    const token = await this.options.tokens.accessToken(false)
    let response = await this.attempt(path, init, token, timeoutMs)
    if (response.status === 401) {
      const fresh = await this.options.tokens.accessToken(true, token)
      response = await this.attempt(path, init, fresh, timeoutMs)
    }
    let body: string
    try {
      body = await response.text()
    } catch (err) {
      throw new ApiError('retryable', `reading the answer failed: ${String(err)}`)
    }
    return classify(response.status, body)
  }

  private async attempt(
    path: string,
    init: RequestInit,
    token: string,
    timeoutMs: number,
  ): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.base}${path}`, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw new ApiError('retryable', err instanceof Error ? err.message : String(err))
    }
  }
}

function excerpt(body: string): string {
  return body.slice(0, BODY_EXCERPT)
}

/** The API's `{"error": "…"}` message, or an excerpt of whatever came back. */
function message(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown }
    if (typeof parsed.error === 'string') return parsed.error
  } catch {
    /* not the API's error shape */
  }
  return excerpt(body)
}

/** Sorts a final status into success or the error the caller acts on. */
function classify(status: number, body: string): string {
  if (status >= 200 && status < 300) return body
  if (status === 401)
    throw new ApiError('unauthorized', 'the sync server did not accept the sign-in', 401)
  if (status === 426)
    throw new ApiError('upgrade-required', 'the sync server needs a newer version of the app', 426)
  if (status === 429) throw new ApiError('retryable', `too many requests: ${message(body)}`, 429)
  if (status >= 400 && status < 500) throw new ApiError('refused', message(body), status)
  // 5xx — including the 503 the API answers while the sign-in server is
  // unreachable — and anything else unexpected.
  throw new ApiError('retryable', `${status}: ${message(body)}`, status)
}

/**
 * A `2xx` body that is not what the API sends — a captive portal's login
 * page, a proxy's error — is not an answer to act on. Retry later.
 */
function parse<T>(body: string): T {
  try {
    return JSON.parse(body) as T
  } catch (err) {
    throw new ApiError('retryable', `unexpected answer (${String(err)}): ${excerpt(body)}`)
  }
}
