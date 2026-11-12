// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { createLinearProvider } from './linearProvider'
import { IssueApiError } from './types'

vi.mock('@/integrations/secrets', () => ({ getSecret: async () => 'lin_api_test' }))

/** Minimal stand-in for the plugin-http Response surface the provider uses. */
function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(headers),
    json: async () => body,
  }
}

const issueNode = {
  id: 'uuid-1',
  identifier: 'ENG-214',
  title: 'Fix login',
  url: 'https://linear.app/acme/issue/ENG-214',
  state: { name: 'In Progress', type: 'started' },
}

describe('linearProvider', () => {
  it('maps issues to the normalised shape', async () => {
    const provider = createLinearProvider(async () =>
      reply(200, { data: { searchIssues: { nodes: [issueNode] } } }),
    )
    expect(await provider.search('login')).toEqual([
      {
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
        title: 'Fix login',
        url: 'https://linear.app/acme/issue/ENG-214',
        stateName: 'In Progress',
        status: 'inProgress',
        kind: 'issue',
      },
    ])
  })

  it('tolerates an issue with no state', async () => {
    const provider = createLinearProvider(async () =>
      reply(200, { data: { searchIssues: { nodes: [{ ...issueNode, state: null }] } } }),
    )
    expect((await provider.search('x'))[0].stateName).toBeNull()
  })

  it('surfaces GraphQL errors returned with HTTP 200', async () => {
    const provider = createLinearProvider(async () =>
      reply(200, { errors: [{ message: 'Invalid filter' }] }),
    )
    await expect(provider.search('x')).rejects.toThrow('Invalid filter')
  })

  it('reports an authentication failure distinctly', async () => {
    const provider = createLinearProvider(async () => reply(401, {}))
    const error = await provider.search('x').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(IssueApiError)
    expect(error).toMatchObject({ kind: 'auth' })
  })

  // The header is an absolute Unix timestamp in milliseconds, not a duration —
  // a stray Number(header) would render "Try again in 1786500000000s".
  it('reports a rate limit with its reset delay converted from an absolute ms timestamp', async () => {
    const resetAtMs = Date.now() + 30_000
    const provider = createLinearProvider(async () =>
      reply(429, {}, { 'x-ratelimit-requests-reset': String(resetAtMs) }),
    )
    const error = (await provider.search('x').catch((e: unknown) => e)) as IssueApiError
    expect(error).toBeInstanceOf(IssueApiError)
    expect(error.kind).toBe('rateLimit')
    // a sane delta, allowing for the few ms the test itself takes to run
    expect(error.retryAfter).toBeGreaterThanOrEqual(28)
    expect(error.retryAfter).toBeLessThanOrEqual(30)
  })

  it('clamps a rate limit reset already in the past to 0 seconds, never negative', async () => {
    const provider = createLinearProvider(async () =>
      reply(429, {}, { 'x-ratelimit-requests-reset': String(Date.now() - 5_000) }),
    )
    const error = await provider.search('x').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(IssueApiError)
    expect(error).toMatchObject({ kind: 'rateLimit', retryAfter: 0 })
  })

  it('reports an unknown retry delay as null when the reset header is absent', async () => {
    const provider = createLinearProvider(async () => reply(429, {}))
    const error = await provider.search('x').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(IssueApiError)
    expect(error).toMatchObject({ kind: 'rateLimit', retryAfter: null })
  })

  it('rethrows an abort unwrapped instead of misclassifying it as a network error', async () => {
    const abort = new DOMException('aborted', 'AbortError')
    const controller = new AbortController()
    const provider = createLinearProvider(async () => {
      controller.abort() // the caller aborts while the request is in flight
      throw abort
    })
    await expect(provider.search('x', controller.signal)).rejects.toBe(abort)
    await expect(provider.search('x', controller.signal)).rejects.not.toBeInstanceOf(IssueApiError)
  })

  // The real @tauri-apps/plugin-http transport does not throw a DOMException on
  // cancellation, so detection must not depend on the error's shape — it must
  // key off the caller-owned signal instead.
  it('rethrows a plain Error unwrapped when the caller has aborted, matching the real transport', async () => {
    const cancelled = new Error('Request cancelled')
    const controller = new AbortController()
    const provider = createLinearProvider(async () => {
      controller.abort()
      throw cancelled
    })
    await expect(provider.search('x', controller.signal)).rejects.toBe(cancelled)
    await expect(provider.search('x', controller.signal)).rejects.not.toBeInstanceOf(IssueApiError)
  })

  describe('suggest', () => {
    const MINE_OPEN = { assignedToMe: true, openOnly: true }

    /** Capture what a suggest() call actually posts. */
    function record(data: unknown) {
      const sent: { query: string; variables: Record<string, unknown> }[] = []
      const provider = createLinearProvider(async (_url, init) => {
        sent.push(
          JSON.parse(init.body ?? '') as { query: string; variables: Record<string, unknown> },
        )
        return reply(200, { data })
      })
      return { provider, sent }
    }

    it("maps the viewer's assigned issues to the normalised shape", async () => {
      const provider = createLinearProvider(async () =>
        reply(200, { data: { viewer: { assignedIssues: { nodes: [issueNode] } } } }),
      )
      expect(await provider.suggest(MINE_OPEN)).toEqual([
        {
          source: 'linear',
          externalId: 'uuid-1',
          identifier: 'ENG-214',
          title: 'Fix login',
          url: 'https://linear.app/acme/issue/ENG-214',
          stateName: 'In Progress',
          status: 'inProgress',
          kind: 'issue',
        },
      ])
    })

    // Asking for `viewer` rather than a configured user id is what makes these
    // "mine": the API key itself identifies the account.
    it("asks for the viewer's own issues when assignedToMe is set", async () => {
      const { provider, sent } = record({ viewer: { assignedIssues: { nodes: [] } } })
      await provider.suggest(MINE_OPEN)
      expect(sent[0].query).toContain('viewer')
      expect(sent[0].query).toContain('assignedIssues')
    })

    it('asks for every issue when assignedToMe is cleared', async () => {
      const { provider, sent } = record({ issues: { nodes: [issueNode] } })
      const found = await provider.suggest({ assignedToMe: false, openOnly: true })

      expect(sent[0].query).not.toContain('viewer')
      expect(sent[0].query).toContain('issues(')
      expect(found).toHaveLength(1) // and reads the nodes off the other root
    })

    // filtering on the state *type*, not a workspace-specific state name
    it('filters out completed and canceled states when openOnly is set', async () => {
      const { provider, sent } = record({ viewer: { assignedIssues: { nodes: [] } } })
      await provider.suggest(MINE_OPEN)
      expect(sent[0].variables.filter).toEqual({
        state: { type: { nin: ['completed', 'canceled'] } },
      })
    })

    // an empty object would still read as a filter to Linear; null is "unfiltered"
    it('sends a null filter — not an empty one — when openOnly is cleared', async () => {
      const { provider, sent } = record({ viewer: { assignedIssues: { nodes: [] } } })
      await provider.suggest({ assignedToMe: true, openOnly: false })
      expect(sent[0].variables.filter).toBeNull()
    })

    it('returns nothing rather than throwing when the viewer has no issues', async () => {
      const provider = createLinearProvider(async () => reply(200, { data: { viewer: null } }))
      expect(await provider.suggest(MINE_OPEN)).toEqual([])
    })

    // the shared request path means auth/rate-limit handling cannot drift between
    // the two queries — this pins that it really is shared
    it('reports a rejected token the same way search does', async () => {
      const provider = createLinearProvider(async () => reply(401, {}))
      await expect(provider.suggest(MINE_OPEN)).rejects.toMatchObject({ kind: 'auth' })
    })
  })

  describe('get', () => {
    const detailNode = {
      ...issueNode,
      description: 'Steps to reproduce…',
      priorityLabel: 'High',
      updatedAt: '2026-08-01T10:00:00.000Z',
      assignee: { displayName: 'Dana' },
      team: { name: 'Engineering' },
      labels: { nodes: [{ name: 'bug' }, { name: 'auth' }] },
    }

    it('maps one issue to the detail shape', async () => {
      const provider = createLinearProvider(async () => reply(200, { data: { issue: detailNode } }))
      expect(await provider.get('uuid-1')).toEqual({
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
        title: 'Fix login',
        url: 'https://linear.app/acme/issue/ENG-214',
        stateName: 'In Progress',
        status: 'inProgress',
        kind: 'issue',
        description: 'Steps to reproduce…',
        assigneeName: 'Dana',
        teamName: 'Engineering',
        priorityLabel: 'High',
        labels: ['bug', 'auth'],
        updatedAt: '2026-08-01T10:00:00.000Z',
      })
    })

    it('asks for the issue by its provider key', async () => {
      let sent = ''
      const provider = createLinearProvider(async (_url, init) => {
        sent = init.body ?? ''
        return reply(200, { data: { issue: detailNode } })
      })
      await provider.get('uuid-1')
      expect((JSON.parse(sent) as { variables: { id: string } }).variables.id).toBe('uuid-1')
    })

    // every optional field really is optional at the source
    it('tolerates an issue with nothing but the basics set', async () => {
      const provider = createLinearProvider(async () =>
        reply(200, {
          data: {
            issue: {
              ...issueNode,
              description: null,
              priorityLabel: null,
              updatedAt: null,
              assignee: null,
              team: null,
              labels: null,
            },
          },
        }),
      )
      expect(await provider.get('uuid-1')).toMatchObject({
        description: null,
        assigneeName: null,
        teamName: null,
        priorityLabel: null,
        labels: [],
        updatedAt: null,
      })
    })

    // a deleted issue is an answer, not a failure — the panel says so rather
    // than showing an error it cannot act on
    it('returns null when the issue no longer exists', async () => {
      const provider = createLinearProvider(async () => reply(200, { data: { issue: null } }))
      expect(await provider.get('gone')).toBeNull()
    })

    it('reports a rejected token the same way search does', async () => {
      const provider = createLinearProvider(async () => reply(401, {}))
      await expect(provider.get('uuid-1')).rejects.toMatchObject({ kind: 'auth' })
    })
  })

  it('sends the token without a Bearer prefix', async () => {
    const seen: Record<string, unknown>[] = []
    const provider = createLinearProvider(async (_url, init) => {
      seen.push(init.headers as Record<string, unknown>)
      return reply(200, { data: { searchIssues: { nodes: [] } } })
    })
    await provider.search('x')
    expect(seen[0].Authorization).toBe('lin_api_test')
  })

  describe('resolve', () => {
    // searchIssues is full text as well as identifiers, so "ENG-214" also
    // returns everything that merely mentions it — those are not the issue the
    // title named, and linking one would be silently wrong
    it('keeps only the exact identifier match', async () => {
      const other = {
        ...issueNode,
        id: 'uuid-2',
        identifier: 'ENG-2140',
        title: 'Mentions ENG-214',
      }
      const provider = createLinearProvider(async () =>
        reply(200, { data: { searchIssues: { nodes: [other, issueNode] } } }),
      )
      const found = await provider.resolve('ENG-214')
      expect(found.map((i) => i.identifier)).toEqual(['ENG-214'])
      expect(found[0].externalId).toBe('uuid-1')
    })

    it('matches an identifier typed in lower case', async () => {
      const provider = createLinearProvider(async () =>
        reply(200, { data: { searchIssues: { nodes: [issueNode] } } }),
      )
      expect(await provider.resolve('eng-214')).toHaveLength(1)
    })

    it('answers with nothing when the issue does not exist', async () => {
      const provider = createLinearProvider(async () =>
        reply(200, { data: { searchIssues: { nodes: [] } } }),
      )
      expect(await provider.resolve('ENG-999')).toEqual([])
    })

    it('sends no request for an empty reference', async () => {
      const transport = vi.fn(async () => reply(200, {}))
      expect(await createLinearProvider(transport).resolve('  ')).toEqual([])
      expect(transport).not.toHaveBeenCalled()
    })
  })

  // the key carries the workspace, so a token is the whole of the configuration
  it('is unconfigured when no token is stored, and ready as soon as there is one', async () => {
    vi.resetModules()
    vi.doMock('@/integrations/secrets', () => ({ getSecret: async () => null }))
    const { createLinearProvider: fresh } = await import('./linearProvider')
    expect(await fresh(async () => reply(200, {})).configuration()).toBe('noToken')

    expect(await createLinearProvider(async () => reply(200, {})).configuration()).toBe('ready')
  })

  // A redirect off api.linear.app would carry the Authorization header past the
  // capability scope, which is only checked against the initial URL — the
  // default (real) transport must refuse to follow any redirect.
  it('never follows a redirect on the real transport, so the token cannot leak past the capability scope', async () => {
    vi.resetModules()
    const httpFetch = vi.fn(async () => reply(200, { data: { searchIssues: { nodes: [] } } }))
    vi.doMock('@/integrations/secrets', () => ({ getSecret: async () => 'lin_api_test' }))
    vi.doMock('@tauri-apps/plugin-http', () => ({ fetch: httpFetch }))
    vi.doMock('@/integrations/accountKeys', async (actual) => ({
      ...(await actual<object>()),
      tokensOnlyInAccount: () => false, // the desktop's default
    }))
    const { createLinearProvider: fresh } = await import('./linearProvider')
    await fresh().search('x')
    expect(httpFetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ maxRedirections: 0 }),
    )
  })
})
