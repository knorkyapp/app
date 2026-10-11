import { describe, it, expect, vi } from 'vitest'
import { ApiError, PROTOCOL, SyncApi, type AccessTokenSource, type UploadOp } from './api'

/** A token source handing out `t1`, then `t2` once forced. */
function tokens(): AccessTokenSource & { calls: Array<[boolean, string | undefined]> } {
  const calls: Array<[boolean, string | undefined]> = []
  let current = 't1'
  return {
    calls,
    async accessToken(force, rejected) {
      calls.push([force, rejected])
      if (force) current = 't2'
      return current
    },
  }
}

const json = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

function api(fetchImpl: typeof fetch, source: AccessTokenSource = tokens()) {
  return new SyncApi({
    base: 'https://api.example/',
    tokens: source,
    deviceId: 'device-1',
    fetch: fetchImpl,
  })
}

const op = (opId: number): UploadOp => ({
  opId,
  op: 'PATCH',
  table: 'workspaces',
  id: `w${opId}`,
  data: { name: 'x' },
  metadata: null,
})

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return 'ok'
  } catch (err) {
    return err instanceof ApiError ? `${err.kind}${err.status ? ':' + err.status : ''}` : 'other'
  }
}

describe('the sync API client', () => {
  it('sorts statuses by what the caller should do', async () => {
    const cases: Array<[number, string]> = [
      [200, 'ok'],
      [401, 'unauthorized:401'],
      [426, 'upgrade-required:426'],
      [429, 'retryable:429'],
      [400, 'refused:400'],
      [413, 'refused:413'],
      [500, 'retryable:500'],
      [503, 'retryable:503'],
    ]
    for (const [status, kind] of cases) {
      const a = api(async () => json(status, { hasData: true, rows: 1 }))
      expect(await kindOf(a.status()), String(status)).toBe(kind)
    }
  })

  it('refreshes a refused token exactly once, naming the one refused', async () => {
    const source = tokens()
    const seen: string[] = []
    const a = api(async (_url, init) => {
      seen.push((init?.headers as Record<string, string>).Authorization)
      return json(401, { error: 'expired' })
    }, source)
    expect(await kindOf(a.status())).toBe('unauthorized:401')
    expect(seen).toEqual(['Bearer t1', 'Bearer t2'])
    expect(source.calls).toEqual([
      [false, undefined],
      [true, 't1'],
    ])
  })

  it('sends nothing when there is no token to be had', async () => {
    const fetchImpl = vi.fn()
    const source: AccessTokenSource = {
      accessToken: async () => {
        throw new ApiError('unauthorized', 'signed out')
      },
    }
    expect(await kindOf(api(fetchImpl, source).status())).toBe('unauthorized')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('treats a network failure and a captive portal page as retryable', async () => {
    const down = api(async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await kindOf(down.status())).toBe('retryable')
    const portal = api(async () => json(200, '<html>Log in to the Wi-Fi</html>'))
    expect(await kindOf(portal.status())).toBe('retryable')
  })

  it('refuses an empty device id', () => {
    expect(
      () => new SyncApi({ base: 'https://api.example', tokens: tokens(), deviceId: '  ' }),
    ).toThrow('device’s id')
  })

  it('reads the PowerSync token and endpoint', async () => {
    const a = api(async (url) => {
      expect(String(url)).toBe('https://api.example/sync/token')
      return json(200, { token: 'ps-token', endpoint: 'https://sync.example' })
    })
    expect(await a.powersyncToken()).toEqual({
      token: 'ps-token',
      endpoint: 'https://sync.example',
    })
  })

  it('uploads with the protocol, device and client headers, and the ops as the protocol says', async () => {
    let request: { url: string; init: RequestInit } | null = null
    const a = api(async (url, init) => {
      request = { url: String(url), init: init! }
      return json(200, {
        results: [{ status: 'applied' }, { status: 'rejected', code: 409, reason: 'dup' }],
      })
    })
    const results = await a.upload('client-9', [op(1), op(2)])
    expect(results[1]).toEqual({ status: 'rejected', code: 409, reason: 'dup' })
    expect(request!.url).toBe('https://api.example/sync/upload')
    expect(request!.init.headers).toMatchObject({
      'X-Sync-Protocol': String(PROTOCOL),
      'X-Sync-Device': 'device-1',
      'X-Sync-Client': 'client-9',
      Authorization: 'Bearer t1',
    })
    expect(JSON.parse(request!.init.body as string)).toEqual({
      ops: [
        {
          opId: 1,
          op: 'PATCH',
          table: 'workspaces',
          id: 'w1',
          data: { name: 'x' },
          metadata: null,
        },
        {
          opId: 2,
          op: 'PATCH',
          table: 'workspaces',
          id: 'w2',
          data: { name: 'x' },
          metadata: null,
        },
      ],
    })
  })

  it('treats an answer with fewer results than ops as retryable', async () => {
    const a = api(async () => json(200, { results: [{ status: 'applied' }] }))
    expect(await kindOf(a.upload('c', [op(1), op(2)]))).toBe('retryable')
  })

  it('asks the history for one row', async () => {
    const a = api(async (url) => {
      expect(String(url)).toBe('https://api.example/sync/history?table=tasks&rowId=t+1')
      return json(200, { changes: [{ seq: 3 }] })
    })
    expect(await a.history('tasks', 't 1')).toEqual([{ seq: 3 }])
  })

  it('reads the MCP address from the metadata document', async () => {
    const a = api(async (url) => {
      expect(String(url)).toBe('https://api.example/.well-known/oauth-protected-resource/mcp')
      return json(200, { resource: 'https://api.example.test/mcp', authorization_servers: [] })
    })
    expect(await a.mcpResource()).toBe('https://api.example.test/mcp')
  })

  it('has no MCP address when the server answers 404', async () => {
    const a = api(async () => json(404, { error: 'not found' }))
    expect(await a.mcpResource()).toBeNull()
  })

  it('fails when the metadata document cannot be read', async () => {
    expect(await kindOf(api(async () => json(500, 'boom')).mcpResource())).toBe('retryable:500')
    expect(await kindOf(api(async () => json(200, { other: 1 })).mcpResource())).toBe('retryable')
  })
})
