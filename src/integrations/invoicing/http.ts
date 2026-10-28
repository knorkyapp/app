import { getSecret } from '@/integrations/secrets'
import { type Transport, tauriTransport, type TransportRequest } from '@/integrations/transport'
import { createRateGate, type RateGate, realGateDeps } from '@/integrations/lexware/gate'
import { InvoiceApiError, type InvoiceErrorKind } from './types'

/** What differs between the invoicing tools' APIs. */
export interface ApiConfig {
  /** For messages: "sevDesk returned 422". */
  name: string
  base: string
  /** The keychain account the token is stored under. */
  account: string
  /** The smallest gap between two requests, from the tool's documented limit. */
  minGapMs: number
  authHeader(token: string): string
  /** The tool's explanation of a refusal, as "field: reason" lines. */
  readIssues(body: unknown): string[]
  /** Sent with every request, e.g. a User-Agent the tool asks for. */
  headers?: Record<string, string>
}

export interface ApiDeps {
  transport?: Transport
  gate?: RateGate
  sleep?: (ms: number) => Promise<void>
  getKey?: () => Promise<string | null>
}

const BACKOFF_MS = [1000, 2000, 4000]

/** One gate per tool, so one tool's limit never slows another's calls. */
const gates = new Map<string, RateGate>()
function gateFor(config: ApiConfig): RateGate {
  let gate = gates.get(config.base)
  if (!gate) {
    gate = createRateGate(config.minGapMs, realGateDeps)
    gates.set(config.base, gate)
  }
  return gate
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function kindFor(status: number): InvoiceErrorKind {
  if (status === 401 || status === 403) return 'unauthorized'
  if (status === 404) return 'notFound'
  if (status === 406 || status === 409) return 'notAllowed'
  if (status === 429) return 'rateLimited'
  if (status >= 500) return 'server'
  return 'badRequest'
}

/**
 * One authenticated call to an invoicing tool. Returns the parsed JSON body as
 * `unknown` — the caller validates it before reading a field.
 *
 * The stored token is read here rather than passed in, so no caller has to
 * hold a secret. A missing token throws `notConfigured` *before* any request
 * goes out: an unauthenticated call would come back as a 401, which reads as
 * "your key is wrong" rather than "you have not set one up".
 */
export async function providerRequest(
  config: ApiConfig,
  path: string,
  init: { method: string; body?: unknown; signal?: AbortSignal },
  deps: ApiDeps = {},
): Promise<unknown> {
  const transport = deps.transport ?? tauriTransport
  const gate = deps.gate ?? gateFor(config)
  const sleep = deps.sleep ?? realSleep
  const getKey = deps.getKey ?? (() => getSecret(config.account))

  const key = await getKey()
  if (!key) throw new InvoiceApiError('notConfigured', `No ${config.name} API key is stored`)

  const headers: Record<string, string> = {
    ...config.headers,
    Authorization: config.authHeader(key),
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
      const response = await gate.run(() => transport(`${config.base}${path}`, request))
      status = response.status
      ok = response.ok
      read = () => response.json()
    } catch (err) {
      throw new InvoiceApiError('network', (err as Error).message)
    }

    // No tool documents Retry-After, so the backoff is fixed rather than read
    // off the response.
    if (status === 429 && attempt < BACKOFF_MS.length) {
      await sleep(BACKOFF_MS[attempt])
      continue
    }
    if (!ok) {
      // the explanation is a bonus: a body that cannot be read changes nothing
      const issues = await read().then(config.readIssues, () => [])
      throw new InvoiceApiError(
        kindFor(status),
        `${config.name} returned ${status}`,
        status,
        issues,
      )
    }
    if (status === 204) return null
    try {
      return await read()
    } catch (err) {
      // The status said yes before the body did anything. A body we cannot
      // read is therefore not a call that failed, and it must not be reported
      // as one: for a create, the thing has already been created.
      throw new InvoiceApiError(
        'createdUnverifiable',
        `${config.name} returned ${status} with an unreadable body: ${(err as Error).message}`,
        status,
      )
    }
  }
}
