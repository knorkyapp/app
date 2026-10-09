// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { ApiError } from '@/sync/api'
import { AuthError } from './errors'
import { beginSignIn, completeSignIn, refreshSession, signOut } from './flow'
import { authorizeUrl, classifyTokenResponse, validateConfig } from './oidc'
import { LogtoTokens } from './tokens'
import { CONFIG, SESSION, fakeProvider, memoryStore } from './testing/fakeProvider'

const REDIRECT = 'https://app.example/auth/callback'

describe('the authorize URL', () => {
  it('carries everything the flow needs, percent-encoded', () => {
    const url = new URL(
      authorizeUrl(
        {
          issuer: 'i',
          authorization_endpoint: 'https://auth.example/oidc/auth',
          token_endpoint: 't',
          jwks_uri: 'j',
        },
        CONFIG,
        { challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM' },
        'st4te',
        REDIRECT,
      ),
    )
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'web-app',
      response_type: 'code',
      scope: 'openid profile email offline_access',
      resource: 'https://api.example',
      redirect_uri: REDIRECT,
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
      state: 'st4te',
      prompt: 'consent',
    })
  })

  it('refuses an incomplete or malformed configuration', () => {
    expect(() => validateConfig({ ...CONFIG, endpoint: ' ' })).toThrow('no server address')
    expect(() => validateConfig({ ...CONFIG, endpoint: 'auth.example' })).toThrow('http://')
    expect(() => validateConfig({ ...CONFIG, clientId: '' })).toThrow('no application id')
    expect(() => validateConfig({ ...CONFIG, resource: '' })).toThrow('no API resource')
    expect(validateConfig({ ...CONFIG, endpoint: `${CONFIG.endpoint}/` }).endpoint).toBe(
      CONFIG.endpoint,
    )
  })
})

describe('token endpoint answers', () => {
  it('are sorted by whether the provider refused', () => {
    const kind = (status: number, body: unknown, grant: 'sign-in' | 'refresh') => {
      try {
        classifyTokenResponse(status, JSON.stringify(body), grant)
        return 'ok'
      } catch (err) {
        return (err as AuthError).kind
      }
    }
    expect(kind(200, { access_token: 'a' }, 'refresh')).toBe('ok')
    expect(kind(400, { error: 'invalid_grant' }, 'refresh')).toBe('provider')
    expect(kind(401, { error: 'invalid_client' }, 'refresh')).toBe('provider')
    expect(kind(400, { error: 'invalid_request' }, 'refresh')).toBe('network')
    expect(kind(400, { error: 'invalid_request' }, 'sign-in')).toBe('provider')
    expect(kind(503, { error: 'invalid_grant' }, 'refresh')).toBe('network')
    expect(kind(502, '<html>', 'sign-in')).toBe('network')
  })
})

describe('the first screen', () => {
  it('opens on the registration page when asked to, and on sign-in otherwise', async () => {
    const provider = await fakeProvider()

    const register = await beginSignIn(provider.fetch, CONFIG, REDIRECT, 'register')
    const signIn = await beginSignIn(provider.fetch, CONFIG, REDIRECT)

    expect(new URL(register.url).searchParams.get('first_screen')).toBe('register')
    expect(new URL(signIn.url).searchParams.has('first_screen')).toBe(false)
  })
})

describe('signing in', () => {
  it('exchanges the code, verifies the id token and stores the session', async () => {
    const provider = await fakeProvider()
    const store = memoryStore()
    const tokens = new LogtoTokens(store, provider.fetch)
    const { url, pending } = await beginSignIn(provider.fetch, CONFIG, REDIRECT)
    const state = new URL(url).searchParams.get('state')!
    provider.script.push({ access: 'a1', refresh: 'r1' })

    const view = await completeSignIn(provider.fetch, store, tokens, pending, { code: 'c', state })

    expect(view).toEqual({
      endpoint: CONFIG.endpoint,
      subject: 'user-1',
      email: 'a@example.com',
      name: 'A',
    })
    expect(store.current).toMatchObject({
      refreshToken: 'r1',
      resource: CONFIG.resource,
      apiUrl: CONFIG.apiUrl,
    })
    expect(provider.forms[0]).toMatchObject({
      grant_type: 'authorization_code',
      code: 'c',
      redirect_uri: REDIRECT,
      code_verifier: pending.verifier,
      resource: CONFIG.resource,
    })
  })

  it('refuses a redirect from another attempt, sending nothing', async () => {
    const provider = await fakeProvider()
    const store = memoryStore()
    const { pending } = await beginSignIn(provider.fetch, CONFIG, REDIRECT)
    await expect(
      completeSignIn(provider.fetch, store, new LogtoTokens(store, provider.fetch), pending, {
        code: 'c',
        state: 'someone else',
      }),
    ).rejects.toMatchObject({ kind: 'state-mismatch' })
    expect(provider.forms).toEqual([])
  })

  it('refuses an id token from another issuer', async () => {
    const provider = await fakeProvider()
    provider.setIssuer('https://evil.example/oidc')
    const store = memoryStore()
    const { url, pending } = await beginSignIn(provider.fetch, CONFIG, REDIRECT)
    provider.script.push({ access: 'a1', refresh: 'r1' })
    await expect(
      completeSignIn(provider.fetch, store, new LogtoTokens(store, provider.fetch), pending, {
        code: 'c',
        state: new URL(url).searchParams.get('state'),
      }),
    ).rejects.toThrow('could not be verified')
    expect(store.current).toBeNull()
  })

  it('refuses a sign-in without a refresh token', async () => {
    const provider = await fakeProvider()
    const store = memoryStore()
    const { url, pending } = await beginSignIn(provider.fetch, CONFIG, REDIRECT)
    provider.script.push({ access: 'a1' })
    await expect(
      completeSignIn(provider.fetch, store, new LogtoTokens(store, provider.fetch), pending, {
        code: 'c',
        state: new URL(url).searchParams.get('state'),
      }),
    ).rejects.toThrow('offline_access')
  })

  it('names the resource it asked for when the provider calls it an invalid target', async () => {
    const provider = await fakeProvider()
    const store = memoryStore()
    const { pending } = await beginSignIn(provider.fetch, CONFIG, REDIRECT)
    await expect(
      completeSignIn(provider.fetch, store, new LogtoTokens(store, provider.fetch), pending, {
        code: null,
        state: null,
        error: 'invalid_target',
      }),
    ).rejects.toThrow('asked for "https://api.example"')
  })
})

describe('access tokens', () => {
  it('reuse a cached token, and refresh — rotating — once it is near expiry', async () => {
    const provider = await fakeProvider()
    const store = memoryStore({ ...SESSION })
    let now = 0
    const tokens = new LogtoTokens(store, provider.fetch, () => now)
    provider.script.push({ access: 'a1', refresh: 'r1', expiresIn: 3600 })
    expect(await tokens.accessToken(false)).toBe('a1')
    expect(await tokens.accessToken(false)).toBe('a1')
    expect(store.current?.refreshToken).toBe('r1')
    now = 3540_000
    provider.script.push({ access: 'a2', refresh: 'r2' })
    expect(await tokens.accessToken(false)).toBe('a2')
    expect(provider.forms.map((f) => f.refresh_token)).toEqual(['r0', 'r1'])
  })

  it('skip a forced refresh when the refused token was already replaced', async () => {
    const provider = await fakeProvider()
    const store = memoryStore({ ...SESSION })
    const tokens = new LogtoTokens(store, provider.fetch)
    provider.script.push({ access: 'a1', refresh: 'r1' }, { access: 'a2', refresh: 'r2' })
    await tokens.accessToken(false)
    expect(await tokens.accessToken(true, 'a1')).toBe('a2')
    expect(await tokens.accessToken(true, 'a1')).toBe('a2')
    expect(provider.forms).toHaveLength(2)
  })

  it('clear the session when the provider refuses the refresh — sign in again', async () => {
    const provider = await fakeProvider()
    const store = memoryStore({ ...SESSION })
    provider.script.push({ status: 400, body: { error: 'invalid_grant' } })
    const err = await new LogtoTokens(store, provider.fetch).accessToken(false).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.kind).toBe('unauthorized')
    expect(store.current).toBeNull()
  })

  it('keep the session through an unreachable provider — retry later', async () => {
    const provider = await fakeProvider()
    const store = memoryStore({ ...SESSION })
    const err = await new LogtoTokens(store, provider.fetch).accessToken(false).catch((e) => e)
    expect(err.kind).toBe('retryable')
    expect(store.current).not.toBeNull()
  })

  it('are unauthorized when nobody is signed in', async () => {
    const provider = await fakeProvider()
    const err = await new LogtoTokens(memoryStore(), provider.fetch)
      .accessToken(false)
      .catch((e) => e)
    expect(err).toMatchObject({ kind: 'unauthorized', message: 'not signed in' })
  })
})

describe('refreshing and signing out', () => {
  it('a refresh rotates the token; another server’s session is forgotten', async () => {
    const provider = await fakeProvider()
    const store = memoryStore({ ...SESSION })
    const tokens = new LogtoTokens(store, provider.fetch)
    provider.script.push({ access: 'a1', refresh: 'r1' })
    expect(await refreshSession(provider.fetch, store, tokens, CONFIG)).toMatchObject({
      subject: 'user-1',
    })
    expect(store.current?.refreshToken).toBe('r1')

    const elsewhere = memoryStore({ ...SESSION, endpoint: 'https://other.example/oidc' })
    expect(await refreshSession(provider.fetch, elsewhere, tokens, CONFIG)).toBeNull()
    expect(elsewhere.current).toBeNull()
  })

  it('a refresh picks up a name and email changed on the profile page', async () => {
    const provider = await fakeProvider()
    const store = memoryStore({ ...SESSION, email: 'a@example.com', name: 'A' })
    const tokens = new LogtoTokens(store, provider.fetch)
    provider.setClaims({ email: 'b@example.com', name: 'B' })
    provider.script.push({ access: 'a1', refresh: 'r1' })

    expect(await refreshSession(provider.fetch, store, tokens, CONFIG)).toMatchObject({
      email: 'b@example.com',
      name: 'B',
    })
    expect(store.current).toMatchObject({ refreshToken: 'r1', email: 'b@example.com', name: 'B' })
  })

  it('the background refresh for sync keeps the name current too', async () => {
    const provider = await fakeProvider()
    const store = memoryStore({ ...SESSION, email: 'a@example.com', name: 'A' })
    provider.setClaims({ email: 'a@example.com', name: 'B' })
    provider.script.push({ access: 'a1', refresh: 'r1' })

    expect(await new LogtoTokens(store, provider.fetch).accessToken(false)).toBe('a1')
    expect(store.current).toMatchObject({ refreshToken: 'r1', name: 'B' })
  })

  it('a removed name is removed here too', async () => {
    const provider = await fakeProvider()
    const store = memoryStore({ ...SESSION, email: 'a@example.com', name: 'A' })
    provider.setClaims({ email: 'a@example.com' })
    provider.script.push({ access: 'a1', refresh: 'r1' })

    await refreshSession(provider.fetch, store, new LogtoTokens(store, provider.fetch), CONFIG)
    expect(store.current?.name).toBeNull()
  })

  it('a refresh without an id token keeps the name it had', async () => {
    const provider = await fakeProvider()
    const store = memoryStore({ ...SESSION, email: 'a@example.com', name: 'A' })
    provider.setClaims({ email: 'b@example.com', name: 'B' })
    provider.script.push({ access: 'a1', refresh: 'r1', idToken: false })

    await refreshSession(provider.fetch, store, new LogtoTokens(store, provider.fetch), CONFIG)
    expect(store.current).toMatchObject({ refreshToken: 'r1', email: 'a@example.com', name: 'A' })
  })

  it('an id token for someone else, or one that does not verify, changes no name', async () => {
    for (const tamper of [
      (p: Awaited<ReturnType<typeof fakeProvider>>) => p.setSubject('user-2'),
      (p: Awaited<ReturnType<typeof fakeProvider>>) => p.setIssuer('https://evil.example/oidc'),
    ]) {
      const provider = await fakeProvider()
      const store = memoryStore({ ...SESSION, email: 'a@example.com', name: 'A' })
      provider.setClaims({ email: 'b@example.com', name: 'B' })
      tamper(provider)
      provider.script.push({ access: 'a1', refresh: 'r1' })

      const view = await refreshSession(
        provider.fetch,
        store,
        new LogtoTokens(store, provider.fetch),
        CONFIG,
      )
      expect(view).toMatchObject({ subject: 'user-1', email: 'a@example.com', name: 'A' })
      // The rotation still counts: the old refresh token is spent.
      expect(store.current).toMatchObject({ refreshToken: 'r1', name: 'A' })
    }
  })

  it('sign-out revokes the refresh token and forgets the session', async () => {
    const provider = await fakeProvider()
    const store = memoryStore({ ...SESSION })
    await signOut(provider.fetch, store, new LogtoTokens(store, provider.fetch), CONFIG)
    expect(provider.revoked).toEqual(['r0'])
    expect(store.current).toBeNull()
  })

  it('sign-out still forgets the session when the provider is unreachable', async () => {
    const store = memoryStore({ ...SESSION })
    const down: typeof fetch = async () => {
      throw new TypeError('Failed to fetch')
    }
    await signOut(down, store, new LogtoTokens(store, down), CONFIG)
    expect(store.current).toBeNull()
  })
})
