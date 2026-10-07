import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose'
import { AuthError } from './errors'

/**
 * The OpenID Connect pieces of signing in: discovery, PKCE, the authorize
 * URL, and the token endpoint's grants. Shared by every platform; each one
 * only differs in how the browser comes back with the code.
 */

/** What this app asks for. `offline_access` is what earns a refresh token. */
export const SCOPES = 'openid profile email offline_access'

/** Where to sign in and what to ask for. */
export interface AuthConfig {
  /** The OIDC issuer, e.g. `https://auth.example.com/oidc`. */
  endpoint: string
  clientId: string
  /** The API resource the access token is issued for. */
  resource: string
  apiUrl: string
}

export interface Discovery {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  jwks_uri: string
  revocation_endpoint?: string
  id_token_signing_alg_values_supported?: string[]
  code_challenge_methods_supported?: string[]
}

export interface TokenResponse {
  access_token: string
  refresh_token?: string
  id_token?: string
  expires_in?: number
}

export interface IdClaims {
  sub: string
  email: string | null
  name: string | null
}

const TIMEOUT_MS = 30_000

/** Trims and checks what the settings provide. */
export function validateConfig(config: AuthConfig): AuthConfig {
  const endpoint = config.endpoint.trim().replace(/\/+$/, '')
  if (endpoint === '') throw new AuthError('not-configured', 'no server address')
  if (!/^https?:\/\//.test(endpoint)) {
    throw new AuthError(
      'not-configured',
      `the server address must start with http:// or https://, got "${endpoint}"`,
    )
  }
  if (config.clientId.trim() === '') throw new AuthError('not-configured', 'no application id')
  if (config.resource.trim() === '') throw new AuthError('not-configured', 'no API resource')
  if (config.apiUrl.trim() === '') throw new AuthError('not-configured', 'no API address')
  return {
    endpoint,
    clientId: config.clientId.trim(),
    resource: config.resource.trim(),
    apiUrl: config.apiUrl.trim().replace(/\/+$/, ''),
  }
}

async function request(
  fetchImpl: typeof fetch,
  url: string,
  init?: RequestInit,
): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (err) {
    throw new AuthError('network', err instanceof Error ? err.message : String(err))
  }
}

export async function fetchDiscovery(
  fetchImpl: typeof fetch,
  endpoint: string,
): Promise<Discovery> {
  const url = `${endpoint.replace(/\/+$/, '')}/.well-known/openid-configuration`
  const response = await request(fetchImpl, url)
  if (!response.ok) throw new AuthError('provider', `${url} returned ${response.status}`)
  let body: Discovery
  try {
    body = (await response.json()) as Discovery
  } catch (err) {
    throw new AuthError('provider', `the discovery document could not be read: ${String(err)}`)
  }
  for (const field of ['issuer', 'authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) {
    if (typeof body[field] !== 'string') {
      throw new AuthError('provider', `the discovery document has no ${field}`)
    }
  }
  return body
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/** A random URL-safe string of `bytes` random bytes. */
export function randomUrlsafe(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/** RFC 7636: a verifier, and its S256 challenge. */
export async function generatePkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomUrlsafe(32)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: base64url(new Uint8Array(digest)) }
}

/**
 * Which page of the login server the browser opens on: signing in, or
 * creating an account. Logto reads `first_screen`; a provider that does not
 * know it ignores it and shows its usual page.
 */
export type FirstScreen = 'sign-in' | 'register'

export function authorizeUrl(
  discovery: Discovery,
  config: AuthConfig,
  pkce: { challenge: string },
  state: string,
  redirectUri: string,
  screen: FirstScreen = 'sign-in',
): string {
  const url = new URL(discovery.authorization_endpoint)
  const params: Array<[string, string]> = [
    ['client_id', config.clientId],
    ['response_type', 'code'],
    ['scope', SCOPES],
    ['resource', config.resource],
    ['redirect_uri', redirectUri],
    ['code_challenge', pkce.challenge],
    ['code_challenge_method', 'S256'],
    ['state', state],
    // Logto issues a refresh token for `offline_access` only with consent.
    ['prompt', 'consent'],
  ]
  if (screen === 'register') params.push(['first_screen', 'register'])
  for (const [k, v] of params) url.searchParams.set(k, v)
  return url.toString()
}

type Grant = 'sign-in' | 'refresh'

/**
 * Sorts a token endpoint answer. A refusal the provider means — any OAuth
 * error for a sign-in, `invalid_grant`/`invalid_client` for a refresh — is a
 * `provider` error; anything else (`5xx`, a non-OAuth body) may pass and is
 * `network`.
 */
export function classifyTokenResponse(status: number, body: string, grant: Grant): TokenResponse {
  if (status >= 200 && status < 300) {
    try {
      return JSON.parse(body) as TokenResponse
    } catch (err) {
      throw new AuthError('network', `the token response could not be read: ${String(err)}`)
    }
  }
  let error: { error?: string; error_description?: string } = {}
  try {
    error = JSON.parse(body)
  } catch {
    /* not an OAuth error body */
  }
  const message =
    typeof error.error === 'string'
      ? error.error_description
        ? `${error.error} (${error.error_description})`
        : error.error
      : `${status}: ${body.slice(0, 200)}`
  const refusal =
    status < 500 &&
    typeof error.error === 'string' &&
    (grant === 'sign-in' || error.error === 'invalid_grant' || error.error === 'invalid_client')
  throw new AuthError(refusal ? 'provider' : 'network', message)
}

export async function postTokenForm(
  fetchImpl: typeof fetch,
  url: string,
  form: Record<string, string>,
  grant: Grant,
): Promise<TokenResponse> {
  const response = await request(fetchImpl, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  })
  let body: string
  try {
    body = await response.text()
  } catch (err) {
    throw new AuthError('network', String(err))
  }
  return classifyTokenResponse(response.status, body, grant)
}

export function codeExchangeForm(
  config: AuthConfig,
  code: string,
  redirectUri: string,
  verifier: string,
): Record<string, string> {
  return {
    grant_type: 'authorization_code',
    client_id: config.clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    resource: config.resource,
  }
}

export function refreshForm(config: AuthConfig, refreshToken: string): Record<string, string> {
  return {
    grant_type: 'refresh_token',
    client_id: config.clientId,
    refresh_token: refreshToken,
    resource: config.resource,
    scope: SCOPES,
  }
}

/**
 * Verifies the ID token's signature against the provider's keys, its issuer,
 * audience and expiry, and returns who signed in.
 */
export async function verifyIdToken(
  fetchImpl: typeof fetch,
  discovery: Discovery,
  config: AuthConfig,
  idToken: string | undefined,
): Promise<IdClaims> {
  if (!idToken) throw new AuthError('provider', 'the server issued no id token')
  try {
    const keys = createRemoteJWKSet(new URL(discovery.jwks_uri), {
      [customFetch]: (url, init) => fetchImpl(url, init),
    })
    const { payload } = await jwtVerify(idToken, keys, {
      issuer: discovery.issuer,
      audience: config.clientId,
    })
    if (typeof payload.sub !== 'string' || payload.sub === '') {
      throw new Error('the id token names no subject')
    }
    return {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      name: typeof payload.name === 'string' ? payload.name : null,
    }
  } catch (err) {
    if (err instanceof AuthError) throw err
    throw new AuthError('provider', `the id token could not be verified: ${String(err)}`)
  }
}

/** Best effort: a sign-out must not be stranded by a revocation that fails. */
export async function revoke(
  fetchImpl: typeof fetch,
  discovery: Discovery,
  config: AuthConfig,
  refreshToken: string,
): Promise<void> {
  if (!discovery.revocation_endpoint) return
  try {
    await request(fetchImpl, discovery.revocation_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: refreshToken,
        token_type_hint: 'refresh_token',
        client_id: config.clientId,
      }).toString(),
    })
  } catch {
    /* best effort */
  }
}

/**
 * The provider's `invalid_target` names no resource; say which one was asked
 * for, since a mistyped API resource is the usual cause.
 */
export function annotateTargetError(err: unknown, config: AuthConfig, appName: string): unknown {
  if (
    err instanceof AuthError &&
    err.kind === 'provider' &&
    err.message.includes('invalid_target')
  ) {
    return new AuthError(
      'provider',
      `${err.message.replace(/^the sign-in server refused: /, '')} — ${appName} asked for "${config.resource}". ` +
        'Register exactly that as the API resource identifier, with no extra spaces.',
    )
  }
  return err
}
