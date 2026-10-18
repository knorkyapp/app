import { ApiError, type AccessTokenSource } from '@/sync/api'
import { AuthError } from './errors'
import {
  fetchDiscovery,
  postTokenForm,
  refreshForm,
  verifyIdToken,
  type AuthConfig,
  type Discovery,
  type TokenResponse,
} from './oidc'
import { syncTarget, type Session, type SessionStore } from './session'
import { createLogger } from '@/utils/log'

const log = createLogger('auth')

/** How long an access token is used: its lifetime less a minute, an hour if unstated. */
function cacheMs(expiresIn: number | undefined): number {
  const secs = Math.max(0, expiresIn ?? 3600)
  return Math.max(0, secs - 60) * 1000
}

/** One at a time, in order. */
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve()
  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn)
    this.tail = result.catch(() => undefined)
    return result
  }
}

interface CacheEntry {
  key: string
  token: string
  expiresAt: number
}

/**
 * Access tokens for the sync API, from the stored session's refresh token.
 *
 * One refresh at a time (`lock`), shared with sign-in and sign-out so a
 * rotation can never be lost between them. A cached token is reused until a
 * minute before it expires; a forced refresh naming the token the server just
 * refused is skipped when someone else has already replaced it.
 *
 * A refresh the provider refuses (`invalid_grant`: revoked, expired, already
 * rotated elsewhere) clears the session: only signing in again helps, and
 * the sync status says so.
 */
export class LogtoTokens implements AccessTokenSource {
  readonly lock = new Mutex()
  private cache: CacheEntry | null = null

  constructor(
    private readonly store: SessionStore,
    private readonly fetchImpl: typeof fetch = (i, init) => globalThis.fetch(i, init),
    private readonly now: () => number = () => Date.now(),
  ) {}

  invalidate(): void {
    this.cache = null
  }

  /** The `AccessTokenSource` the sync API asks. Errors come back as `ApiError`s. */
  async accessToken(force: boolean, rejected?: string): Promise<string> {
    try {
      return await this.lock.run(() => this.tokenLocked(force, rejected))
    } catch (err) {
      if (err instanceof AuthError) {
        // Transient: the sign-in server or the store may well answer next time.
        const kind = err.kind === 'network' || err.kind === 'storage' ? 'retryable' : 'unauthorized'
        throw new ApiError(kind, err.message)
      }
      throw err
    }
  }

  private async tokenLocked(force: boolean, rejected?: string): Promise<string> {
    const now = this.now()
    if (!force && this.cache && now < this.cache.expiresAt) return this.cache.token
    const session = await this.store.load()
    if (!session) throw new AuthError('not-signed-in')
    const { apiUrl, resource } = syncTarget(session)
    const key = JSON.stringify([
      session.endpoint,
      session.clientId,
      session.subject,
      resource,
      apiUrl,
    ])
    if (this.cache?.key === key && now < this.cache.expiresAt) {
      if (!force) return this.cache.token
      if (rejected !== undefined && this.cache.token !== rejected) return this.cache.token
    }
    return this.refreshAndCache(session, key, apiUrl, resource)
  }

  private async refreshAndCache(
    session: Session,
    key: string,
    apiUrl: string,
    resource: string,
  ): Promise<string> {
    const config = { endpoint: session.endpoint, clientId: session.clientId, resource, apiUrl }
    const discovery = await fetchDiscovery(this.fetchImpl, config.endpoint)
    let tokens: TokenResponse
    try {
      tokens = await postTokenForm(
        this.fetchImpl,
        discovery.token_endpoint,
        refreshForm(config, session.refreshToken),
        'refresh',
      )
    } catch (err) {
      if (err instanceof AuthError && err.kind === 'provider') {
        await this.store.clear()
        this.invalidate()
      }
      throw err
    }
    await persistRefresh(this.fetchImpl, discovery, config, this.store, session, tokens)
    this.cache = {
      key,
      token: tokens.access_token,
      expiresAt: this.now() + cacheMs(tokens.expires_in),
    }
    return tokens.access_token
  }
}

/**
 * Saves what a refresh brought: the rotated refresh token first, since the old
 * one is already spent, then the name and email from its id token.
 */
export async function persistRefresh(
  fetchImpl: typeof fetch,
  discovery: Discovery,
  config: AuthConfig,
  store: SessionStore,
  session: Session,
  tokens: TokenResponse,
): Promise<Session> {
  const rotated = tokens.refresh_token
    ? { ...session, refreshToken: tokens.refresh_token }
    : session
  await store.save(rotated)
  const current = await withFreshIdentity(fetchImpl, discovery, config, rotated, tokens.id_token)
  if (current !== rotated) await store.save(current)
  return current
}

/**
 * The name and email from the id token a refresh brought, so a change made on
 * the profile page shows here without signing in again. Kept as they were
 * when there is no id token, when it does not verify, or when it names
 * someone else — never a reason to fail a refresh that already rotated.
 */
async function withFreshIdentity(
  fetchImpl: typeof fetch,
  discovery: Discovery,
  config: AuthConfig,
  session: Session,
  idToken: string | undefined,
): Promise<Session> {
  if (!idToken) return session
  try {
    const claims = await verifyIdToken(fetchImpl, discovery, config, idToken)
    if (claims.sub !== session.subject) {
      log.warn('a refreshed id token names another subject; keeping the stored name')
      return session
    }
    if (claims.email === session.email && claims.name === session.name) return session
    return { ...session, email: claims.email, name: claims.name }
  } catch (err) {
    log.warn('could not read the name from a refreshed id token', err)
    return session
  }
}
