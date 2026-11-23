import { ApiError, parse } from '@/sync/apiClient'
import { isTauri } from '@/storage'
import { integrationsChanged } from './revision'
import { accountApi, type AccountApi } from './accountApi'
import { IssueApiError, type TokenCheck } from './issues/types'

/** Whether a token can only be kept in the account: in the browser, which
 *  has no OS keychain. */
export function tokensOnlyInAccount(): boolean {
  return !isTauri()
}

/** The services whose token can be kept in the account: the issue trackers
 *  and the AI chat's services. */
export type AccountProvider = 'linear' | 'github' | 'anthropic' | 'openai' | 'google'

/** What `GET /integrations/{provider}` answers. */
export interface AccountKeyStatus {
  /** whether the server can store keys at all */
  available: boolean
  connected: boolean
}

/** Where `client` comes from: injectable for tests. */
export type AccountClient = () => Promise<AccountApi | null>

/**
 * One provider's token in the account: stored sealed on our server, checked
 * by the service before it is stored, and never handed back. `forward` sends
 * a request to the service through the server, with that token.
 */
export function accountKeys(provider: AccountProvider, client: AccountClient = accountApi) {
  async function signedIn(): Promise<AccountApi> {
    const api = await client()
    if (!api) throw new IssueApiError('auth', 'not signed in')
    return api
  }

  async function status(): Promise<AccountKeyStatus> {
    const api = await client()
    if (!api) return { available: false, connected: false }
    return parse<AccountKeyStatus>(await api.send(`/integrations/${provider}`, { method: 'GET' }))
  }

  return {
    status,

    async hasKey(): Promise<boolean> {
      try {
        return (await status()).connected
      } catch {
        return false // the server cannot be asked: as good as no key for now
      }
    },

    /** Whether a token could be stored in the account: signed in, and the
     *  server able to seal it. */
    async available(): Promise<boolean> {
      try {
        return (await status()).available
      } catch {
        return false
      }
    },

    /** The service checks the token before the server stores it. */
    async saveKey(key: string): Promise<TokenCheck> {
      try {
        const api = await signedIn()
        const text = await api.send(`/integrations/${provider}/key`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key }),
        })
        integrationsChanged()
        return { ok: true, name: parse<{ name: string }>(text).name }
      } catch (err) {
        // `400`: the service said no, or it could never have been a token
        if (err instanceof ApiError && err.status === 400) return { ok: false, reason: 'rejected' }
        if (
          err instanceof IssueApiError ||
          (err instanceof ApiError && err.kind === 'unauthorized')
        )
          return { ok: false, reason: 'signedOut' }
        return { ok: false, message: (err as Error).message }
      }
    },

    async deleteKey(): Promise<void> {
      await (
        await signedIn()
      ).send(`/integrations/${provider}/key`, {
        method: 'DELETE',
      })
      integrationsChanged()
    },

    /** One request to the service, through `route`; the server's wrapped
     *  answer. Throws an `IssueApiError`. */
    async forward<T>(route: string, body: unknown, signal?: AbortSignal): Promise<T> {
      const api = await signedIn()
      try {
        const text = await api.send(`/integrations/${provider}/${route}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: typeof body === 'string' ? body : JSON.stringify(body),
          signal,
        })
        return parse<T>(text)
      } catch (err) {
        throw asIssueError(err)
      }
    },
  }
}

export type AccountKeys = ReturnType<typeof accountKeys>

/** Our server's refusals, in the terms the issue panel acts on. */
function asIssueError(err: unknown): Error {
  if (!(err instanceof ApiError)) return err as Error
  // no key stored, a key that no longer opens, or signed out: only the user can help
  if (err.kind === 'unauthorized' || err.status === 404)
    return new IssueApiError('auth', err.message)
  if (err.kind === 'retryable') return new IssueApiError('network', err.message)
  return new IssueApiError('api', err.message)
}

/**
 * The device's way first, the account's when the device holds no token: on
 * the desktop a token can live in either place, and one entered on this very
 * device is the one the user means here.
 */
export async function deviceFirst<T extends { hasKey(): Promise<boolean> }>(
  device: T,
  account: T,
): Promise<T> {
  return (await device.hasKey()) ? device : account
}
