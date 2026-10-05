import { ApiClient, ApiError, parse } from '@/sync/apiClient'
import type { TransportResponse } from '@/integrations/transport'
import { integrationsChanged } from '@/integrations/revision'
import type { LinearAccess } from './linearAccess'
import { IssueApiError, type TokenCheck } from './types'

/** What `GET /integrations/linear` answers. */
export interface LinearKeyStatus {
  /** whether the server can store keys at all */
  available: boolean
  connected: boolean
}

/** Linear's answer, as the server wraps it. */
interface Wrapped {
  status: number
  rateLimitReset: string | null
  body: unknown
}

/** Our API as the signed-in web app calls it; null while signed out. */
export async function webApiClient(): Promise<ApiClient | null> {
  // loaded on first use: the desktop never needs the web runtime
  const { currentSyncSession, webRuntime } = await import('@/sync/web/webRuntime')
  const [rt, session] = await Promise.all([webRuntime(), currentSyncSession()])
  return rt && session ? new ApiClient({ base: session.apiUrl, tokens: rt.tokens }) : null
}

/** The header the provider reads the end of a rate-limit window from. */
const RATE_LIMIT_RESET = 'x-ratelimit-requests-reset'

/**
 * Linear through our server, for the web app: the key is stored there,
 * sealed, and never comes back. `client` is null while signed out.
 */
export function webLinearAccess(
  client: () => Promise<ApiClient | null> = webApiClient,
): LinearAccess & {
  status(): Promise<LinearKeyStatus>
  saveKey(key: string): Promise<TokenCheck>
  deleteKey(): Promise<void>
} {
  async function signedIn(): Promise<ApiClient> {
    const api = await client()
    if (!api) throw new IssueApiError('auth', 'Sign in to use Linear in the browser')
    return api
  }

  async function status(): Promise<LinearKeyStatus> {
    const api = await client()
    if (!api) return { available: false, connected: false }
    return parse<LinearKeyStatus>(await api.send('/integrations/linear', { method: 'GET' }))
  }

  return {
    status,

    async hasKey() {
      try {
        return (await status()).connected
      } catch {
        return false // the server cannot be asked: as good as no key for now
      }
    },

    async send(body, signal) {
      const api = await signedIn()
      let answer: Wrapped
      try {
        const text = await api.send('/integrations/linear/graphql', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal,
        })
        answer = parse<Wrapped>(text)
      } catch (err) {
        throw asIssueError(err)
      }
      return unwrap(answer)
    },

    /** Linear checks the key before the server stores it. */
    async saveKey(key) {
      try {
        const api = await signedIn()
        const text = await api.send('/integrations/linear/key', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key }),
        })
        integrationsChanged()
        return { ok: true, name: parse<{ name: string }>(text).name }
      } catch (err) {
        return { ok: false, message: (err as Error).message }
      }
    },

    async deleteKey() {
      await (await signedIn()).send('/integrations/linear/key', { method: 'DELETE' })
      integrationsChanged()
    },
  }
}

/** Our server's answer, read as Linear's own. */
function unwrap(answer: Wrapped): TransportResponse {
  return {
    status: answer.status,
    ok: answer.status >= 200 && answer.status < 300,
    headers: {
      get: (name) => (name.toLowerCase() === RATE_LIMIT_RESET ? answer.rateLimitReset : null),
    },
    json: async () => answer.body,
  }
}

/** Our server's refusals, in the terms the issue panel acts on. */
function asIssueError(err: unknown): Error {
  if (!(err instanceof ApiError)) return err as Error
  // no key stored, a key that no longer opens, or signed out: only the user can help
  if (err.kind === 'unauthorized' || err.status === 404)
    return new IssueApiError('auth', err.message)
  if (err.kind === 'retryable') return new IssueApiError('network', err.message)
  return new IssueApiError('api', err.message)
}
