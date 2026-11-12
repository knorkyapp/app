// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { ApiClient } from '@/sync/apiClient'
import { integrationsRevision } from '@/integrations/revision'
import { createLinearProviderOver } from './linearProvider'
import { IssueApiError } from './types'
import { accountLinearAccess } from './accountLinearAccess'

const SESSION_TOKEN = 'session-token'

/** Our API, answering each path with what `routes` gives for it. */
function server(routes: Record<string, (init: RequestInit) => [number, unknown]>) {
  const calls: { path: string; init: RequestInit }[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    calls.push({ path, init: init ?? {} })
    const route = routes[`${init?.method ?? 'GET'} ${path}`]
    const [status, body] = route ? route(init ?? {}) : [404, { error: 'no route' }]
    return new Response(status === 204 ? null : JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  const client = new ApiClient({
    base: 'https://api.example.test',
    tokens: { accessToken: async () => SESSION_TOKEN },
    fetch: fetchImpl,
  })
  return { client: async () => client, calls }
}

const wrapped =
  (status: number, body: unknown, rateLimitReset: string | null = null) =>
  (): [number, unknown] => [200, { status, rateLimitReset, body }]

describe('accountLinearAccess', () => {
  it('searches Linear through the server, signed in with the session, not the key', async () => {
    const api = server({
      'POST /integrations/linear/graphql': wrapped(200, {
        data: {
          searchIssues: {
            nodes: [{ id: 'u1', identifier: 'ENG-1', title: 'T', url: 'https://l/1', state: null }],
          },
        },
      }),
    })
    const provider = createLinearProviderOver(accountLinearAccess(api.client))

    const issues = await provider.search('login')

    expect(issues.map((i) => i.identifier)).toEqual(['ENG-1'])
    const [call] = api.calls
    expect((call.init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${SESSION_TOKEN}`,
    )
    expect(JSON.parse(String(call.init.body))).toMatchObject({ variables: { term: 'login' } })
  })

  /** A revoked key is Linear's 401 inside a 200: not the session expiring. */
  it("reads Linear's own refusal and rate limit from the wrapped answer", async () => {
    const reset = String(Date.now() + 30_000)
    const refused = createLinearProviderOver(
      accountLinearAccess(
        server({ 'POST /integrations/linear/graphql': wrapped(401, null) }).client,
      ),
    )
    const limited = createLinearProviderOver(
      accountLinearAccess(
        server({ 'POST /integrations/linear/graphql': wrapped(429, null, reset) }).client,
      ),
    )

    await expect(refused.search('x')).rejects.toMatchObject({ kind: 'auth' })
    const err = (await limited.search('x').catch((e) => e)) as IssueApiError
    expect(err.kind).toBe('rateLimit')
    expect(err.retryAfter).toBeGreaterThan(20)
  })

  it('calls a missing key an auth problem, so the import stops asking', async () => {
    const access = accountLinearAccess(
      server({
        'POST /integrations/linear/graphql': () => [404, { error: 'no Linear key is stored' }],
      }).client,
    )

    await expect(access.send('{}')).rejects.toMatchObject({
      kind: 'auth',
      message: 'no Linear key is stored',
    })
  })

  it('has no key, and sends nothing, while signed out', async () => {
    const access = accountLinearAccess(async () => null)

    expect(await access.hasKey()).toBe(false)
    expect(await createLinearProviderOver(access).configuration()).toBe('noToken')
    await expect(access.send('{}')).rejects.toMatchObject({ kind: 'auth' })
  })

  it('reports whether the server holds a key', async () => {
    const access = accountLinearAccess(
      server({ 'GET /integrations/linear': () => [200, { available: true, connected: true }] })
        .client,
    )

    expect(await access.hasKey()).toBe(true)
  })

  it('saves a key Linear accepts, and announces it', async () => {
    const api = server({ 'PUT /integrations/linear/key': () => [200, { name: 'Ada' }] })
    const before = integrationsRevision.value

    const check = await accountLinearAccess(api.client).saveKey('lin_api_x')

    expect(check).toEqual({ ok: true, name: 'Ada' })
    expect(JSON.parse(String(api.calls[0].init.body))).toEqual({ key: 'lin_api_x' })
    expect(integrationsRevision.value).toBe(before + 1)
  })

  it('says Linear rejected the key, for the screen to word', async () => {
    const api = server({
      'PUT /integrations/linear/key': () => [400, { error: 'Linear rejected the key' }],
    })
    const before = integrationsRevision.value

    const check = await accountLinearAccess(api.client).saveKey('lin_api_bad')

    expect(check).toEqual({ ok: false, reason: 'rejected' })
    expect(integrationsRevision.value).toBe(before)
  })

  it('deletes the stored key', async () => {
    const api = server({ 'DELETE /integrations/linear/key': () => [204, null] })

    await accountLinearAccess(api.client).deleteKey()

    expect(api.calls.map((c) => `${c.init.method} ${c.path}`)).toEqual([
      'DELETE /integrations/linear/key',
    ])
  })
})
