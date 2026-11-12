// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { canAccessRepo, createGithubProvider, listRepos, verifyToken } from './githubProvider'
import { IssueApiError } from './types'

vi.mock('@/integrations/secrets', () => ({ getSecret: async () => 'gh_test' }))

const repos = { list: ['acme/web'] as string[] }
vi.mock('./githubRepos', () => ({ loadRepos: async () => repos.list }))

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
  number: 214,
  title: 'Fix login',
  html_url: 'https://github.com/acme/web/issues/214',
  state: 'open',
  repository_url: 'https://api.github.com/repos/acme/web',
}

/** Capture the URLs a call actually asks for. */
function record(body: unknown, status = 200) {
  const urls: string[] = []
  const provider = createGithubProvider(async (url) => {
    urls.push(url)
    return reply(status, body)
  })
  /** The decoded `q` of the last request — what GitHub is really being asked. */
  const query = () => new URL(urls[urls.length - 1]).searchParams.get('q')
  return { provider, urls, query }
}

describe('githubProvider', () => {
  beforeEach(() => {
    repos.list = ['acme/web']
  })

  it('maps issues to the normalised shape', async () => {
    const provider = createGithubProvider(async () => reply(200, { items: [issueNode] }))
    expect(await provider.search('login')).toEqual([
      {
        source: 'github',
        // owner/repo#number: enough on its own to fetch the issue again, which
        // GitHub's numeric id is not
        externalId: 'acme/web#214',
        identifier: 'web#214',
        title: 'Fix login',
        url: 'https://github.com/acme/web/issues/214',
        // a machine value, worded by the screen
        stateName: 'open',
        status: 'todo',
        kind: 'issue',
      },
    ])
  })

  it('marks a pull request as one, since the same search returns both', async () => {
    const provider = createGithubProvider(async () =>
      reply(200, {
        items: [{ ...issueNode, pull_request: { merged_at: null } }],
      }),
    )
    const [found] = await provider.search('x')
    expect(found.kind).toBe('pull')
  })

  it('reports merged and draft, which live outside the state field', async () => {
    const merged = createGithubProvider(async () =>
      reply(200, {
        items: [
          { ...issueNode, state: 'closed', pull_request: { merged_at: '2026-08-01T00:00:00Z' } },
        ],
      }),
    )
    expect((await merged.search('x'))[0]).toMatchObject({ stateName: 'merged', status: 'done' })

    const draft = createGithubProvider(async () =>
      reply(200, { items: [{ ...issueNode, draft: true, pull_request: { merged_at: null } }] }),
    )
    expect((await draft.search('x'))[0]).toMatchObject({
      stateName: 'draft',
      status: 'inProgress',
    })
  })

  it('falls back to the html url when no repository url is present', async () => {
    const provider = createGithubProvider(async () =>
      reply(200, { items: [{ ...issueNode, repository_url: undefined }] }),
    )
    expect((await provider.search('x'))[0].externalId).toBe('acme/web#214')
  })

  // A hit we cannot address is one that could never be added as a task: the
  // externalId is what the link stores and what `get` needs.
  it('drops a hit whose repository cannot be resolved rather than inventing one', async () => {
    const provider = createGithubProvider(async () =>
      reply(200, {
        items: [{ ...issueNode, repository_url: undefined, html_url: 'https://example.invalid/x' }],
      }),
    )
    expect(await provider.search('x')).toEqual([])
  })

  describe('scope', () => {
    it('restricts the search to the configured repositories', async () => {
      repos.list = ['acme/web', 'acme/api']
      const { provider, query } = record({ items: [] })
      await provider.search('login')
      // advanced search reads a space between two repo: terms as AND, which
      // no issue satisfies
      expect(query()).toBe('login (repo:acme/web OR repo:acme/api)')
    })

    // GitHub allows five AND/OR/NOT operators in one query
    it('splits many repositories into one search per five, and joins the hits', async () => {
      repos.list = ['a/1', 'a/2', 'a/3', 'a/4', 'a/5', 'a/6']
      const { provider, urls } = record({ items: [issueNode] })
      const found = await provider.search('login')
      expect(urls.map((u) => new URL(u).searchParams.get('q'))).toEqual([
        'login (repo:a/1 OR repo:a/2 OR repo:a/3 OR repo:a/4 OR repo:a/5)',
        'login repo:a/6',
      ])
      expect(found).toHaveLength(2)
    })

    it('suggests the latest of every group first', async () => {
      repos.list = ['a/1', 'a/2', 'a/3', 'a/4', 'a/5', 'a/6']
      const older = { ...issueNode, number: 1, updated_at: '2026-01-01T00:00:00Z' }
      const newer = { ...issueNode, number: 2, updated_at: '2026-02-01T00:00:00Z' }
      let call = 0
      const provider = createGithubProvider(async () =>
        reply(200, { items: [call++ === 0 ? older : newer] }),
      )
      const found = await provider.suggest({ assignedToMe: false, openOnly: false })
      expect(found.map((i) => i.identifier)).toEqual(['web#2', 'web#1'])
    })

    it('names a single repository without a group', async () => {
      const { provider, query } = record({ items: [] })
      await provider.search('login')
      expect(query()).toBe('login repo:acme/web')
    })

    // Without a scope the query would answer from all of GitHub, which is a
    // different feature than "my repositories" — asking at all would be wrong.
    it('asks nothing at all when no repository is configured', async () => {
      repos.list = []
      const { provider, urls } = record({ items: [] })
      expect(await provider.search('login')).toEqual([])
      expect(await provider.suggest({ assignedToMe: true, openOnly: true })).toEqual([])
      expect(urls).toEqual([])
    })

    // "connect GitHub" over a token that is already stored is not a problem the
    // user has — the panel can only say what is missing if this does
    it('reports a stored token with no repositories as unscoped, not unconnected', async () => {
      repos.list = []
      expect(await createGithubProvider(async () => reply(200, {})).configuration()).toBe('noScope')
      repos.list = ['acme/web']
      expect(await createGithubProvider(async () => reply(200, {})).configuration()).toBe('ready')
    })
  })

  describe('suggest', () => {
    const MINE_OPEN = { assignedToMe: true, openOnly: true }

    // assignee:@me resolves against the token's own user, so no configured
    // username is needed — the same trick as Linear's `viewer`.
    it('asks for my open issues, newest first, when both filters are set', async () => {
      const { provider, query, urls } = record({ items: [] })
      await provider.suggest(MINE_OPEN)
      expect(query()).toBe('repo:acme/web assignee:@me is:open')
      expect(new URL(urls[0]).searchParams.get('sort')).toBe('updated')
    })

    it('drops each qualifier as its filter is cleared', async () => {
      const { provider, query } = record({ items: [] })
      await provider.suggest({ assignedToMe: false, openOnly: true })
      expect(query()).toBe('repo:acme/web is:open')
      await provider.suggest({ assignedToMe: false, openOnly: false })
      expect(query()).toBe('repo:acme/web')
    })

    it('maps the results the same way search does', async () => {
      const provider = createGithubProvider(async () => reply(200, { items: [issueNode] }))
      expect((await provider.suggest(MINE_OPEN))[0].identifier).toBe('web#214')
    })

    it('reports a rejected token the same way search does', async () => {
      const provider = createGithubProvider(async () => reply(401, {}))
      await expect(provider.suggest(MINE_OPEN)).rejects.toMatchObject({ kind: 'auth' })
    })
  })

  describe('errors', () => {
    it('reports an authentication failure distinctly', async () => {
      const provider = createGithubProvider(async () => reply(401, {}))
      const error = await provider.search('x').catch((e: unknown) => e)
      expect(error).toBeInstanceOf(IssueApiError)
      expect(error).toMatchObject({ kind: 'auth' })
    })

    // GitHub answers "too many requests" with 403 as well as 429; only the
    // headers tell that apart from "your token may not".
    it('reads a 403 with an exhausted budget as a rate limit, not a bad token', async () => {
      const resetAtSeconds = Math.floor(Date.now() / 1000) + 30
      const provider = createGithubProvider(async () =>
        reply(
          403,
          {},
          { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetAtSeconds) },
        ),
      )
      const error = (await provider.search('x').catch((e: unknown) => e)) as IssueApiError
      expect(error.kind).toBe('rateLimit')
      // the header is an absolute timestamp in seconds, not a duration
      expect(error.retryAfter).toBeGreaterThanOrEqual(28)
      expect(error.retryAfter).toBeLessThanOrEqual(30)
    })

    it('reads a plain 403 as a rejected token', async () => {
      const provider = createGithubProvider(async () => reply(403, {}))
      await expect(provider.search('x')).rejects.toMatchObject({ kind: 'auth' })
    })

    it('prefers retry-after, which is already a delay, over the reset timestamp', async () => {
      const provider = createGithubProvider(async () =>
        reply(429, {}, { 'retry-after': '60', 'x-ratelimit-reset': '1' }),
      )
      await expect(provider.search('x')).rejects.toMatchObject({
        kind: 'rateLimit',
        retryAfter: 60,
      })
    })

    it('clamps a reset already in the past to 0 seconds, never negative', async () => {
      const provider = createGithubProvider(async () =>
        reply(
          429,
          {},
          {
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) - 5),
          },
        ),
      )
      await expect(provider.search('x')).rejects.toMatchObject({ kind: 'rateLimit', retryAfter: 0 })
    })

    it('reports an unknown retry delay as null rather than inventing one', async () => {
      const provider = createGithubProvider(async () => reply(429, {}))
      await expect(provider.search('x')).rejects.toMatchObject({
        kind: 'rateLimit',
        retryAfter: null,
      })
    })

    it('rethrows an abort unwrapped instead of misclassifying it as a network error', async () => {
      const cancelled = new Error('Request cancelled')
      const controller = new AbortController()
      const provider = createGithubProvider(async () => {
        controller.abort()
        throw cancelled
      })
      await expect(provider.search('x', controller.signal)).rejects.toBe(cancelled)
      await expect(provider.search('x', controller.signal)).rejects.not.toBeInstanceOf(
        IssueApiError,
      )
    })

    it('classifies a transport failure the caller did not cancel as a network error', async () => {
      const provider = createGithubProvider(async () => {
        throw new Error('dns went away')
      })
      await expect(provider.search('x')).rejects.toMatchObject({ kind: 'network' })
    })
  })

  describe('get', () => {
    const detailNode = {
      ...issueNode,
      body: 'Steps to reproduce…',
      updated_at: '2026-08-01T10:00:00.000Z',
      assignee: { login: 'dana' },
      labels: [{ name: 'bug' }, { name: 'auth' }],
    }

    it('maps one issue to the detail shape', async () => {
      const provider = createGithubProvider(async () => reply(200, detailNode))
      expect(await provider.get('acme/web#214')).toEqual({
        source: 'github',
        externalId: 'acme/web#214',
        identifier: 'web#214',
        title: 'Fix login',
        url: 'https://github.com/acme/web/issues/214',
        // a machine value, worded by the screen
        stateName: 'open',
        status: 'todo',
        kind: 'issue',
        description: 'Steps to reproduce…',
        assigneeName: 'dana',
        // GitHub's nearest thing to Linear's team
        teamName: 'acme/web',
        // GitHub has no priority field, and guessing one from labels would be
        // an invention
        priorityLabel: null,
        labels: ['bug', 'auth'],
        updatedAt: '2026-08-01T10:00:00.000Z',
      })
    })

    // A renamed or moved repository: GitHub answers the old name with a 301
    // naming the new place, by the repository's id.
    describe('a moved repository', () => {
      const moved = (url: string) => reply(301, { message: 'Moved Permanently', url })

      it('follows GitHub to where it moved, keeping the stored key', async () => {
        const urls: string[] = []
        const provider = createGithubProvider(async (url) => {
          urls.push(url)
          return url.includes('/repositories/')
            ? reply(200, { ...detailNode, html_url: 'https://github.com/new/web/issues/214' })
            : moved('https://api.github.com/repositories/42/issues/214')
        })
        const issue = await provider.get('acme/web#214')
        expect(urls).toEqual([
          'https://api.github.com/repos/acme/web/issues/214',
          'https://api.github.com/repositories/42/issues/214',
        ])
        expect(issue?.externalId).toBe('acme/web#214')
        expect(issue?.url).toBe('https://github.com/new/web/issues/214')
      })

      it('follows no move off GitHub’s API, so the token stays there', async () => {
        const urls: string[] = []
        const provider = createGithubProvider(async (url) => {
          urls.push(url)
          return moved('https://api.github.com.evil.example/repositories/42/issues/214')
        })
        await expect(provider.get('acme/web#214')).rejects.toMatchObject({ kind: 'api' })
        expect(urls).toHaveLength(1)
      })

      it('follows one move, not a chain of them', async () => {
        const urls: string[] = []
        const provider = createGithubProvider(async (url) => {
          urls.push(url)
          return moved('https://api.github.com/repositories/42/issues/214')
        })
        await expect(provider.get('acme/web#214')).rejects.toMatchObject({ kind: 'api' })
        expect(urls).toHaveLength(2)
      })
    })

    // the issues endpoint serves pull requests too, so one call covers both
    it('asks the issues endpoint for the repo and number in the key', async () => {
      const { provider, urls } = record(detailNode)
      await provider.get('acme/web#214')
      expect(urls[0]).toBe('https://api.github.com/repos/acme/web/issues/214')
    })

    // GitHub is removing the singular `assignee`; the array is the field that
    // survives, and the panel has room for one name
    it('reads the first of the assignees array in preference to the singular field', async () => {
      const provider = createGithubProvider(async () =>
        reply(200, { ...detailNode, assignee: { login: 'dana' }, assignees: [{ login: 'sam' }] }),
      )
      expect((await provider.get('acme/web#214'))?.assigneeName).toBe('sam')
    })

    it('still reads the singular field from an API version that only sends that', async () => {
      const provider = createGithubProvider(async () => reply(200, detailNode))
      expect((await provider.get('acme/web#214'))?.assigneeName).toBe('dana')
    })

    it('tolerates an issue with nothing but the basics set', async () => {
      const provider = createGithubProvider(async () =>
        reply(200, {
          ...issueNode,
          body: null,
          updated_at: null,
          assignee: null,
          labels: null,
        }),
      )
      expect(await provider.get('acme/web#214')).toMatchObject({
        description: null,
        assigneeName: null,
        priorityLabel: null,
        labels: [],
        updatedAt: null,
      })
    })

    // a deleted issue is an answer, not a failure
    it('returns null when the issue no longer exists', async () => {
      const provider = createGithubProvider(async () => reply(404, {}))
      expect(await provider.get('acme/web#214')).toBeNull()
      const gone = createGithubProvider(async () => reply(410, {}))
      expect(await gone.get('acme/web#214')).toBeNull()
    })

    // a hand-edited URL: offering a Retry that can never succeed would be worse
    it('answers a malformed key with "no such issue" rather than an error', async () => {
      const { provider, urls } = record(detailNode)
      expect(await provider.get('not-a-key')).toBeNull()
      expect(urls).toEqual([])
    })

    it('reports a rejected token the same way search does', async () => {
      const provider = createGithubProvider(async () => reply(401, {}))
      await expect(provider.get('acme/web#214')).rejects.toMatchObject({ kind: 'auth' })
    })
  })

  it('sends the token as a bearer credential, with the API version pinned', async () => {
    const seen: Record<string, string>[] = []
    const provider = createGithubProvider(async (_url, init) => {
      seen.push(init.headers)
      return reply(200, { items: [] })
    })
    await provider.search('x')
    expect(seen[0].Authorization).toBe('Bearer gh_test')
    expect(seen[0]['X-GitHub-Api-Version']).toBe('2022-11-28')
  })

  // repositories alone are not a connection: the token is what talks to GitHub
  it('reports a missing token as such, even with repositories configured', async () => {
    vi.resetModules()
    vi.doMock('@/integrations/secrets', () => ({ getSecret: async () => null }))
    vi.doMock('./githubRepos', () => ({ loadRepos: async () => ['acme/web'] }))
    const { createGithubProvider: fresh } = await import('./githubProvider')
    expect(await fresh(async () => reply(200, {})).configuration()).toBe('noToken')
  })

  // A redirect off api.github.com would carry the Authorization header past the
  // capability scope, which is only checked against the initial URL.
  it('never follows a redirect on the real transport, so the token cannot leak past the capability scope', async () => {
    vi.resetModules()
    const httpFetch = vi.fn(async () => reply(200, { items: [] }))
    vi.doMock('@/integrations/secrets', () => ({ getSecret: async () => 'gh_test' }))
    vi.doMock('./githubRepos', () => ({ loadRepos: async () => ['acme/web'] }))
    vi.doMock('@tauri-apps/plugin-http', () => ({ fetch: httpFetch }))
    vi.doMock('@/integrations/accountKeys', async (actual) => ({
      ...(await actual<object>()),
      tokensOnlyInAccount: () => false, // the desktop's default
    }))
    const { createGithubProvider: fresh } = await import('./githubProvider')
    await fresh().search('x')
    expect(httpFetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ maxRedirections: 0 }),
    )
  })

  describe('pullsFor', () => {
    const pr = (number: number, repo = 'acme/web') => ({
      number,
      title: `PR ${number}`,
      html_url: `https://github.com/${repo}/pull/${number}`,
      state: 'open',
      pull_request: { merged_at: null },
      repository: { full_name: repo },
    })
    const mention = (issue: object) => ({
      event: 'cross-referenced',
      source: { type: 'issue', issue },
    })

    it('asks for the issue’s timeline', async () => {
      const { provider, urls } = record([])
      await provider.pullsFor!('acme/web#214')
      expect(urls).toHaveLength(1)
      expect(urls[0]).toContain('/repos/acme/web/issues/214/timeline?per_page=100')
    })

    it('finds the pull requests that mention the issue, each once', async () => {
      const { provider } = record([
        mention(pr(51)),
        { event: 'labeled' },
        // an issue that mentions it is not a pull request
        mention({ ...issueNode, number: 300, html_url: 'https://github.com/acme/web/issues/300' }),
        mention(pr(51)),
        mention(pr(7, 'acme/api')),
      ])
      const found = await provider.pullsFor!('acme/web#214')
      expect(found.map((p) => [p.externalId, p.identifier, p.kind])).toEqual([
        ['acme/web#51', 'web#51', 'pull'],
        ['acme/api#7', 'api#7', 'pull'],
      ])
    })

    it('has none for an id that names no issue, without asking', async () => {
      const { provider, urls } = record([])
      expect(await provider.pullsFor!('not a key')).toEqual([])
      expect(urls).toHaveLength(0)
    })

    it('has none for an issue that no longer exists', async () => {
      const { provider } = record({ message: 'Not Found' }, 404)
      expect(await provider.pullsFor!('acme/web#214')).toEqual([])
    })
  })

  describe('resolve', () => {
    // a bare number says nothing about which repository it belongs to, and
    // GitHub's search would answer with every issue whose text contains it
    it('asks each configured repository for that issue number', async () => {
      repos.list = ['acme/web', 'acme/api']
      const { provider, urls } = record(issueNode)
      await provider.resolve('214')
      expect(urls).toEqual([
        'https://api.github.com/repos/acme/web/issues/214',
        'https://api.github.com/repos/acme/api/issues/214',
      ])
    })

    it('answers with one issue per repository that has it', async () => {
      repos.list = ['acme/web', 'acme/api']
      const provider = createGithubProvider(async (url) =>
        url.includes('/acme/api/')
          ? reply(404, {})
          : reply(200, { ...issueNode, repository_url: undefined }),
      )
      const found = await provider.resolve('214')
      // the repo comes from the URL asked, not from a field the payload may omit
      expect(found.map((i) => i.externalId)).toEqual(['acme/web#214'])
    })

    it('answers with nothing when no repository has the issue', async () => {
      const provider = createGithubProvider(async () => reply(404, {}))
      expect(await provider.resolve('999')).toEqual([])
    })

    it('sends no request for a reference that is not a number', async () => {
      const transport = vi.fn(async () => reply(200, {}))
      expect(await createGithubProvider(transport).resolve('ENG-214')).toEqual([])
      expect(transport).not.toHaveBeenCalled()
    })
  })

  // What the settings picker offers instead of asking the user to type names.
  describe('listRepos', () => {
    const repoNode = {
      full_name: 'acme/web',
      updated_at: '2026-08-01T10:00:00.000Z',
      private: true,
    }

    it('maps the repositories the token can reach', async () => {
      expect(await listRepos(undefined, async () => reply(200, [repoNode]))).toEqual([
        { fullName: 'acme/web', updatedAt: '2026-08-01T10:00:00.000Z', private: true },
      ])
    })

    // most recently updated first: on a settings screen, the repositories worth
    // tracking are the ones being worked in
    it('asks for the most recently updated first', async () => {
      const urls: string[] = []
      await listRepos(undefined, async (url) => {
        urls.push(url)
        return reply(200, [])
      })
      const params = new URL(urls[0]).searchParams
      expect(urls[0]).toContain('/user/repos')
      expect(params.get('sort')).toBe('updated')
      expect(params.get('direction')).toBe('desc')
      expect(params.get('per_page')).toBe('100')
    })

    it('follows the pages until one comes back short', async () => {
      const full = Array.from({ length: 100 }, (_, i) => ({ ...repoNode, full_name: `acme/r${i}` }))
      const pages: string[] = []
      const found = await listRepos(undefined, async (url) => {
        pages.push(new URL(url).searchParams.get('page') ?? '')
        return reply(200, pages.length === 1 ? full : [repoNode])
      })
      expect(pages).toEqual(['1', '2'])
      expect(found).toHaveLength(101)
    })

    // an account that can see thousands of org repositories must not page
    // forever on a settings screen — the box is a filter, not an archive
    it('stops at a page cap rather than paging forever', async () => {
      const full = Array.from({ length: 100 }, (_, i) => ({ ...repoNode, full_name: `acme/r${i}` }))
      let calls = 0
      const found = await listRepos(undefined, async () => {
        calls += 1
        return reply(200, full)
      })
      expect(calls).toBe(3)
      expect(found).toHaveLength(300)
    })

    it('stops on the first empty page without asking for another', async () => {
      let calls = 0
      await listRepos(undefined, async () => {
        calls += 1
        return reply(200, [])
      })
      expect(calls).toBe(1)
    })

    it('skips a repository it could not name in a query', async () => {
      const found = await listRepos(undefined, async () =>
        reply(200, [{ updated_at: null }, repoNode]),
      )
      expect(found.map((r) => r.fullName)).toEqual(['acme/web'])
    })

    // the picker shows this failure in the same words the panel does
    it('reports a rejected token as an auth failure', async () => {
      await expect(listRepos(undefined, async () => reply(401, {}))).rejects.toMatchObject({
        kind: 'auth',
      })
    })
  })

  // listRepos answers "repositories I have something to do with", which is not
  // the same set as "repositories this token can read" — so one typed in by hand
  // is asked about directly.
  describe('canAccessRepo', () => {
    it('asks GitHub about the repository itself', async () => {
      const urls: string[] = []
      await canAccessRepo('acme/web', undefined, async (url) => {
        urls.push(url)
        return reply(200, { full_name: 'acme/web' })
      })
      expect(urls).toEqual(['https://api.github.com/repos/acme/web'])
    })

    it('is true when the token can read it', async () => {
      expect(
        await canAccessRepo('acme/web', undefined, async () =>
          reply(200, { full_name: 'acme/web' }),
        ),
      ).toBe(true)
    })

    // GitHub answers 404 rather than 403 for a repository the token may not see,
    // so this is also what a private repo outside the token's reach looks like
    it('is false when GitHub says there is no such repository for this token', async () => {
      expect(await canAccessRepo('other/private', undefined, async () => reply(404, {}))).toBe(
        false,
      )
    })

    // "cannot tell" is not "no" — refusing what was typed on the strength of a
    // rate limit would blame the wrong thing
    it('throws rather than answering false when the token itself is rejected', async () => {
      await expect(
        canAccessRepo('acme/web', undefined, async () => reply(401, {})),
      ).rejects.toMatchObject({ kind: 'auth' })
    })

    it('refuses a name that could not be a repository, without asking', async () => {
      const urls: string[] = []
      const answer = await canAccessRepo('../../evil', undefined, async (url) => {
        urls.push(url)
        return reply(200, {})
      })
      expect(answer).toBe(false)
      expect(urls).toEqual([])
    })
  })

  describe('verifyToken', () => {
    it('accepts a token and reports the login it belongs to', async () => {
      expect(await verifyToken('gh_good', async () => reply(200, { login: 'dana' }))).toEqual({
        ok: true,
        name: 'dana',
      })
    })

    it('rejects a token GitHub refuses', async () => {
      const check = await verifyToken('gh_bad', async () => reply(401, {}))
      expect(check.ok).toBe(false)
      expect(check.reason).toBe('rejected')
    })

    it('rejects a response that is not a user rather than reporting success', async () => {
      expect((await verifyToken('gh', async () => reply(200, {}))).ok).toBe(false)
    })

    it('reports a transport failure instead of throwing', async () => {
      const check = await verifyToken('gh', async () => {
        throw new Error('offline')
      })
      expect(check).toEqual({ ok: false, message: 'offline' })
    })
  })
})
