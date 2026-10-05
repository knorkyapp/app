/**
 * Requests to our own API with the signed-in user's access token. Every call
 * sends the current token; a `401` earns exactly one forced refresh (naming
 * the token that was refused, so two callers hitting the same stale token
 * refresh once between them) and one retry. A failure comes back as an
 * `ApiError` sorted by what the caller should *do*.
 */

/** How much of an unexpected response body goes into an error message. */
const BODY_EXCERPT = 200
/** How long any request may take, but the upload. */
const REQUEST_TIMEOUT_MS = 30_000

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

export interface ApiClientOptions {
  base: string
  tokens: AccessTokenSource
  /** Injectable for tests. */
  fetch?: typeof fetch
}

export class ApiClient {
  private readonly base: string
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: ApiClientOptions) {
    this.base = options.base.replace(/\/+$/, '')
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  }

  /**
   * Sends the request with a bearer token; on `401`, forces one refresh of
   * that very token and sends it once more. The body of a `2xx` answer, or
   * the error the status means.
   */
  async send(path: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<string> {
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
        // the caller's own cancel, if any, as well as the time limit
        signal: init.signal
          ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw new ApiError('retryable', err instanceof Error ? err.message : String(err))
    }
  }
}

export function excerpt(body: string): string {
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
export function parse<T>(body: string): T {
  try {
    return JSON.parse(body) as T
  } catch (err) {
    throw new ApiError('retryable', `unexpected answer (${String(err)}): ${excerpt(body)}`)
  }
}
