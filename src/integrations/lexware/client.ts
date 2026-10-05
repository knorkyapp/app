import { getSecret } from '@/integrations/secrets'
import { type Transport, tauriTransport, type TransportRequest } from '@/integrations/transport'
import type { ConfigurationState, TokenCheck } from '@/integrations/issues/types'
import { createRateGate, type RateGate, realGateDeps } from './gate'
import { readIssues } from './issues'
import { LexwareApiError, type LexwareErrorKind } from './types'

/** The current gateway. `api.lexoffice.io` was retired in December 2025. */
export const LEXWARE_BASE = 'https://api.lexware.io'
export const LEXWARE_ACCOUNT = 'lexware'
/** Where the key in the settings field comes from — beside the account it is
 *  stored under, so the two cannot describe different things. */
export const LEXWARE_TOKEN_URL = 'https://app.lexware.de/addons/public-api'
/** The web app, for permalinks. Not the API host. */
export const LEXWARE_APP_BASE = 'https://app.lexware.de'

/** 2 requests per second, documented. */
const MIN_GAP_MS = 500
const BACKOFF_MS = [1000, 2000, 4000]

const defaultGate = createRateGate(MIN_GAP_MS, realGateDeps)
const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export interface LexwareDeps {
  transport?: Transport
  gate?: RateGate
  sleep?: (ms: number) => Promise<void>
  getKey?: () => Promise<string | null>
}

function kindFor(status: number): LexwareErrorKind {
  if (status === 401 || status === 403) return 'unauthorized'
  if (status === 404) return 'notFound'
  if (status === 406 || status === 409) return 'notAllowed'
  if (status === 429) return 'rateLimited'
  if (status >= 500) return 'server'
  return 'badRequest'
}

/**
 * One authenticated Lexware call. Returns the parsed JSON body as `unknown` —
 * the caller validates it with a zod schema before reading a field.
 *
 * The stored key is read here rather than passed in, so no caller has to hold a
 * secret. A missing key throws `notConfigured` *before* any request goes out: an
 * unauthenticated call would come back as a 401, which reads as "your key is
 * wrong" rather than "you have not set one up".
 */
export async function lexwareRequest(
  path: string,
  init: { method: string; body?: unknown; signal?: AbortSignal },
  deps: LexwareDeps = {},
): Promise<unknown> {
  const transport = deps.transport ?? tauriTransport
  const gate = deps.gate ?? defaultGate
  const sleep = deps.sleep ?? realSleep
  const getKey = deps.getKey ?? (() => getSecret(LEXWARE_ACCOUNT))

  const key = await getKey()
  if (!key) throw new LexwareApiError('notConfigured', 'No Lexware API key is stored')

  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    Accept: 'application/json',
  }
  const request: TransportRequest = { method: init.method, headers, signal: init.signal }
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    request.body = JSON.stringify(init.body)
  }

  for (let attempt = 0; ; attempt++) {
    let status: number
    let ok: boolean
    let read: () => Promise<unknown>
    try {
      const response = await gate.run(() => transport(`${LEXWARE_BASE}${path}`, request))
      status = response.status
      ok = response.ok
      read = () => response.json()
    } catch (err) {
      throw new LexwareApiError('network', (err as Error).message)
    }

    // No Retry-After is documented, so the backoff is fixed rather than read
    // off the response.
    if (status === 429 && attempt < BACKOFF_MS.length) {
      await sleep(BACKOFF_MS[attempt])
      continue
    }
    if (!ok) {
      // the explanation is a bonus: a body that cannot be read changes nothing
      const issues = await read().then(readIssues, () => [])
      throw new LexwareApiError(kindFor(status), `Lexware returned ${status}`, status, issues)
    }
    if (status === 204) return null
    try {
      return await read()
    } catch (err) {
      // The status said yes before the body did anything. A body we cannot
      // read is therefore not a call that failed, and it must not be reported
      // as one: for a create, the thing has already been created.
      throw new LexwareApiError(
        'createdUnverifiable',
        `Lexware returned ${status} with an unreadable body: ${(err as Error).message}`,
        status,
      )
    }
  }
}

/**
 * Check a key the user just typed. It takes the candidate directly, never the
 * stored one, because the point is to test a key before storing it.
 *
 * Any 2xx counts and the body is not parsed: the /v1/profile response shape is
 * not fully documented, and inventing a required field here would reject a
 * working key.
 */
export async function verifyToken(
  token: string,
  transport: Transport = tauriTransport,
): Promise<TokenCheck> {
  try {
    const response = await transport(`${LEXWARE_BASE}/v1/profile`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    })
    if (response.status === 401 || response.status === 403) {
      return { ok: false, message: 'Authentication failed' }
    }
    if (!response.ok) return { ok: false, message: `Lexware returned ${response.status}` }
    return { ok: true }
  } catch (err) {
    return { ok: false, message: (err as Error).message }
  }
}

/** Lexware has no second requirement beyond the key, so there is no 'noScope'. */
export async function lexwareConfiguration(deps: LexwareDeps = {}): Promise<ConfigurationState> {
  const getKey = deps.getKey ?? (() => getSecret(LEXWARE_ACCOUNT))
  return (await getKey()) ? 'ready' : 'noToken'
}
