import { APP_NAME } from '@/config/app'
import { AuthError } from './errors'
import {
  annotateTargetError,
  authorizeUrl,
  codeExchangeForm,
  fetchDiscovery,
  generatePkce,
  postTokenForm,
  randomUrlsafe,
  refreshForm,
  revoke,
  validateConfig,
  verifyIdToken,
  type AuthConfig,
  type FirstScreen,
} from './oidc'
import { viewOf, type Session, type SessionStore, type SessionView } from './session'
import { persistRefresh, type LogtoTokens } from './tokens'

/**
 * Signing in, refreshing and signing out, shared by every platform. A
 * platform supplies where the session lives (`SessionStore`) and how the
 * browser comes back with the code: a redirect to the web app, or the
 * desktop's loopback listener.
 */

/** What has to survive the trip to the sign-in page and back. */
export interface PendingSignIn {
  config: AuthConfig
  verifier: string
  state: string
  redirectUri: string
}

/** The sign-in page to send the user to, and what to keep until they return. */
export async function beginSignIn(
  fetchImpl: typeof fetch,
  rawConfig: AuthConfig,
  redirectUri: string,
  screen: FirstScreen = 'sign-in',
): Promise<{ url: string; pending: PendingSignIn }> {
  const config = validateConfig(rawConfig)
  const discovery = await fetchDiscovery(fetchImpl, config.endpoint)
  if (!discovery.code_challenge_methods_supported?.includes('S256')) {
    throw new AuthError('provider', 'the server does not support PKCE with S256')
  }
  const pkce = await generatePkce()
  const state = randomUrlsafe(32)
  return {
    url: authorizeUrl(discovery, config, pkce, state, redirectUri, screen),
    pending: { config, verifier: pkce.verifier, state, redirectUri },
  }
}

/**
 * Exchanges the code the sign-in page sent back for tokens, verifies who
 * signed in, and stores the session.
 */
export async function completeSignIn(
  fetchImpl: typeof fetch,
  store: SessionStore,
  tokens: LogtoTokens,
  pending: PendingSignIn,
  callback: { code: string | null; state: string | null; error?: string | null },
): Promise<SessionView> {
  const { config } = pending
  if (callback.error) {
    throw annotateTargetError(new AuthError('provider', callback.error), config, APP_NAME)
  }
  if (!callback.code || callback.state !== pending.state) throw new AuthError('state-mismatch')
  return tokens.lock.run(async () => {
    const discovery = await fetchDiscovery(fetchImpl, config.endpoint)
    let response
    try {
      response = await postTokenForm(
        fetchImpl,
        discovery.token_endpoint,
        codeExchangeForm(config, callback.code!, pending.redirectUri, pending.verifier),
        'sign-in',
      )
    } catch (err) {
      throw annotateTargetError(err, config, APP_NAME)
    }
    const claims = await verifyIdToken(fetchImpl, discovery, config, response.id_token)
    if (!response.refresh_token) {
      throw new AuthError(
        'provider',
        'the server issued no refresh token — check that the application requests offline_access',
      )
    }
    const session: Session = {
      endpoint: config.endpoint,
      clientId: config.clientId,
      subject: claims.sub,
      email: claims.email,
      name: claims.name,
      refreshToken: response.refresh_token,
      resource: config.resource,
      apiUrl: config.apiUrl,
    }
    await store.save(session)
    tokens.invalidate()
    return viewOf(session)
  })
}

/**
 * Checks the stored session against the sign-in server, rotating its refresh
 * token. Resolves to who is signed in, or `null` — when nobody is, or the
 * session belonged to another server. A refusal clears the session.
 */
export async function refreshSession(
  fetchImpl: typeof fetch,
  store: SessionStore,
  tokens: LogtoTokens,
  rawConfig: AuthConfig,
): Promise<SessionView | null> {
  const config = validateConfig(rawConfig)
  return tokens.lock.run(async () => {
    const session = await store.load()
    if (!session) return null
    if (session.endpoint !== config.endpoint) {
      await store.clear()
      tokens.invalidate()
      return null
    }
    const discovery = await fetchDiscovery(fetchImpl, config.endpoint)
    try {
      const response = await postTokenForm(
        fetchImpl,
        discovery.token_endpoint,
        refreshForm(config, session.refreshToken),
        'refresh',
      )
      return viewOf(await persistRefresh(fetchImpl, discovery, config, store, session, response))
    } catch (err) {
      if (err instanceof AuthError && err.kind === 'provider') {
        await store.clear()
        tokens.invalidate()
      }
      throw err
    }
  })
}

/** Revokes the refresh token (best effort) and forgets the session. */
export async function signOut(
  fetchImpl: typeof fetch,
  store: SessionStore,
  tokens: LogtoTokens,
  rawConfig: AuthConfig,
): Promise<void> {
  const config = validateConfig(rawConfig)
  await tokens.lock.run(async () => {
    const session = await store.load()
    if (!session) return
    try {
      const discovery = await fetchDiscovery(fetchImpl, config.endpoint)
      await revoke(fetchImpl, discovery, config, session.refreshToken)
    } catch {
      /* best effort: never strand the user signed in */
    }
    await store.clear()
    tokens.invalidate()
  })
}
