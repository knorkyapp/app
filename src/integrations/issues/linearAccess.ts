import { getSecret } from '@/integrations/secrets'
import { isTauri } from '@/storage'
import { type Transport, type TransportResponse, tauriTransport } from '@/integrations/transport'
import { IssueApiError } from './types'

export const LINEAR_ENDPOINT = 'https://api.linear.app/graphql'
export const LINEAR_ACCOUNT = 'linear'

/**
 * How Linear is reached with the user's key. The desktop keeps the key in the
 * OS keychain and calls Linear itself; the web app keeps it on our server,
 * which calls Linear for it (`webLinearAccess`). Either way the answer is
 * Linear's own, so the provider reads it the same way.
 */
export interface LinearAccess {
  /** Whether a key is stored where this access looks for it. */
  hasKey(): Promise<boolean>
  /**
   * Post one GraphQL document (`{"query", "variables"}`, as JSON). Throws an
   * `IssueApiError('auth')` when no key is stored.
   */
  send(body: string, signal?: AbortSignal): Promise<TransportResponse>
}

/** Whether the user's Linear key lives on our server: in the browser, which
 *  has no OS keychain. */
export function linearKeyOnServer(): boolean {
  return !isTauri()
}

/** The desktop's: the key from the OS keychain, Linear called directly. */
export function keychainLinearAccess(transport: Transport = tauriTransport): LinearAccess {
  return {
    async hasKey() {
      return (await getSecret(LINEAR_ACCOUNT)) !== null
    },
    async send(body, signal) {
      const token = await getSecret(LINEAR_ACCOUNT)
      if (!token) throw new IssueApiError('auth', 'No Linear token configured')
      return transport(LINEAR_ENDPOINT, {
        method: 'POST',
        // no "Bearer" — Linear rejects a prefixed personal API key
        headers: { 'Content-Type': 'application/json', Authorization: token },
        body,
        signal,
      })
    },
  }
}
