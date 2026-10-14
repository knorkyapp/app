import { getSecret } from '@/integrations/secrets'
import {
  accountKeys,
  deviceFirst,
  tokensOnlyInAccount,
  type AccountClient,
} from '@/integrations/accountKeys'
import { accountApi } from '@/integrations/accountApi'
import { type Transport, type TransportResponse, tauriTransport } from '@/integrations/transport'
import { IssueApiError, type TokenCheck } from './types'

export const GITHUB_ENDPOINT = 'https://api.github.com'
export const GITHUB_ACCOUNT = 'github'

/**
 * How GitHub is reached with the user's token, as `/user`, `/repos/…` and
 * `/search/issues` paths. On the desktop the token can sit in the OS keychain
 * (GitHub called directly) or in the account (called through our server);
 * the web app has only the account. Either way the answer is GitHub's own.
 */
export interface GithubAccess {
  /** Whether a token is stored where this access looks for it. */
  hasKey(): Promise<boolean>
  /** One `GET`. Throws an `IssueApiError('auth')` when no token is stored. */
  get(path: string, signal?: AbortSignal): Promise<TransportResponse>
}

export function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    // Pinning the version means a future default cannot reshape these payloads
    // underneath us without a code change.
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

/** The desktop's own: the token from the OS keychain, GitHub called directly. */
export function keychainGithubAccess(transport: Transport = tauriTransport): GithubAccess {
  return {
    async hasKey() {
      return (await getSecret(GITHUB_ACCOUNT)) !== null
    },
    async get(path, signal) {
      const token = await getSecret(GITHUB_ACCOUNT)
      if (!token) throw new IssueApiError('auth', 'No GitHub token configured')
      return transport(`${GITHUB_ENDPOINT}${path}`, {
        method: 'GET',
        headers: githubHeaders(token),
        signal,
      })
    },
  }
}

/** GitHub's answer, as the server wraps it. */
interface Wrapped {
  status: number
  headers: Record<string, string>
  body: unknown
}

/** GitHub through our server, with the token kept in the account. */
export function accountGithubAccess(client: AccountClient = accountApi): GithubAccess & {
  available(): Promise<boolean>
  saveKey(key: string): Promise<TokenCheck>
  deleteKey(): Promise<void>
} {
  const keys = accountKeys('github', client)
  return {
    hasKey: keys.hasKey,
    available: keys.available,
    saveKey: keys.saveKey,
    deleteKey: keys.deleteKey,
    async get(path, signal) {
      const answer = await keys.forward<Wrapped>('rest', { path }, signal)
      return {
        status: answer.status,
        ok: answer.status >= 200 && answer.status < 300,
        headers: { get: (name) => answer.headers[name.toLowerCase()] ?? null },
        json: async () => answer.body,
      }
    },
  }
}

/** The keychain's token first, the account's when this device holds none. */
export function eitherGithubAccess(device: GithubAccess, account: GithubAccess): GithubAccess {
  return {
    async hasKey() {
      return (await device.hasKey()) || (await account.hasKey())
    },
    async get(path, signal) {
      return (await deviceFirst(device, account)).get(path, signal)
    },
  }
}

/** This platform's way to GitHub; a `transport` given means the keychain's
 *  over it, as tests use. */
export function githubAccess(transport?: Transport): GithubAccess {
  if (transport) return keychainGithubAccess(transport)
  if (tokensOnlyInAccount()) return accountGithubAccess()
  return eitherGithubAccess(keychainGithubAccess(), accountGithubAccess())
}
