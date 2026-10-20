import { describe, it, expect, vi } from 'vitest'
import { fetchGithubStatuses, REPOS_PER_QUERY, SINCE_MARGIN_MS } from './githubStatuses'
import type { GithubAccess } from './githubAccess'

vi.mock('./githubRepos', () => ({ loadRepos: async () => [] }))

type Routes = (path: string) => { status: number; body?: unknown }

function access(routes: Routes) {
  const paths: string[] = []
  const fake: GithubAccess = {
    hasKey: async () => true,
    async get(path) {
      paths.push(path)
      const { status, body } = routes(path)
      return {
        status,
        ok: status >= 200 && status < 300,
        headers: { get: () => null },
        json: async () => body,
      }
    },
  }
  const searches = () =>
    paths
      .filter((p) => p.startsWith('/search/'))
      .map((p) => new URL(p, 'https://x').searchParams.get('q'))
  return { fake, paths, searches }
}

function node(repo: string, number: number, extra: Record<string, unknown> = {}) {
  return {
    number,
    title: `#${number}`,
    html_url: `https://github.com/${repo}/issues/${number}`,
    repository_url: `https://api.github.com/repos/${repo}`,
    state: 'open',
    ...extra,
  }
}

const AT = '2026-10-15T10:00:00.000Z'
// to the second, as GitHub's search writes a time
const since = '2026-10-15T09:50:00Z'
expect(Date.parse(AT) - Date.parse(since)).toBe(SINCE_MARGIN_MS)

describe('fetchGithubStatuses', () => {
  it('asks about an issue never checked by itself, once', async () => {
    const { fake, paths } = access((path) =>
      path === '/repos/acme/web/issues/1'
        ? { status: 200, body: node('acme/web', 1, { state: 'closed', state_reason: 'completed' }) }
        : { status: 404 },
    )

    const result = await fetchGithubStatuses(fake, [{ externalId: 'acme/web#1', checkedAt: null }])

    expect(paths).toEqual(['/repos/acme/web/issues/1'])
    expect(result).toEqual({
      reports: [{ externalId: 'acme/web#1', status: 'done', statusName: 'closed' }],
      checked: ['acme/web#1'],
    })
  })

  it('finds what changed since the last check in one search, and takes the rest as unchanged', async () => {
    const { fake, paths, searches } = access(() => ({
      status: 200,
      body: {
        total_count: 2,
        items: [
          node('acme/web', 1, {
            pull_request: { merged_at: '2026-10-15T09:00:00Z' },
            state: 'closed',
          }),
          // touched, but not linked to a task here
          node('acme/api', 9),
        ],
      },
    }))

    const result = await fetchGithubStatuses(fake, [
      { externalId: 'acme/web#1', checkedAt: AT },
      { externalId: 'acme/web#2', checkedAt: AT },
      { externalId: 'acme/api#3', checkedAt: '2026-10-15T11:00:00.000Z' },
    ])

    expect(paths).toHaveLength(1)
    // the oldest window, a margin wide for the search index to catch up
    expect(searches()).toEqual([`(repo:acme/web OR repo:acme/api) updated:>=${since}`])
    expect(result.reports).toEqual([
      { externalId: 'acme/web#1', status: 'done', statusName: 'merged' },
    ])
    expect(result.checked.sort()).toEqual(['acme/api#3', 'acme/web#1', 'acme/web#2'])
  })

  it('matches the repository whatever case GitHub answers it in', async () => {
    const { fake } = access(() => ({
      status: 200,
      body: {
        total_count: 1,
        items: [node('Acme/Web', 4, { state: 'closed', state_reason: 'not_planned' })],
      },
    }))
    const result = await fetchGithubStatuses(fake, [{ externalId: 'acme/web#4', checkedAt: AT }])
    expect(result.reports).toEqual([
      { externalId: 'acme/web#4', status: 'canceled', statusName: 'notPlanned' },
    ])
  })

  it('asks one by one about what a search too long to show in full might hold', async () => {
    const { fake, paths } = access((path) =>
      path.startsWith('/search/')
        ? { status: 200, body: { total_count: 250, items: [node('acme/web', 1)] } }
        : {
            status: 200,
            body: node('acme/web', 2, { draft: true, pull_request: { merged_at: null } }),
          },
    )

    const result = await fetchGithubStatuses(fake, [
      { externalId: 'acme/web#1', checkedAt: AT },
      { externalId: 'acme/web#2', checkedAt: AT },
    ])

    expect(paths.slice(1)).toEqual(['/repos/acme/web/issues/2'])
    expect(result.reports).toEqual([
      { externalId: 'acme/web#1', status: 'todo', statusName: 'open' },
      { externalId: 'acme/web#2', status: 'inProgress', statusName: 'draft' },
    ])
  })

  it('splits the repositories into groups GitHub accepts', async () => {
    const repos = Array.from({ length: REPOS_PER_QUERY + 1 }, (_, i) => `acme/r${i}`)
    const { fake, searches } = access(() => ({ status: 200, body: { total_count: 0, items: [] } }))
    await fetchGithubStatuses(
      fake,
      repos.map((r) => ({ externalId: `${r}#1`, checkedAt: AT })),
    )
    expect(searches()).toHaveLength(2)
    expect(searches()[1]).toBe(`repo:acme/r${REPOS_PER_QUERY} updated:>=${since}`)
  })

  // checked all the same: asking about it by itself on every run would cost
  // a request each time for an answer that does not change
  // a rate limit part-way must not throw away what was already read
  it('keeps what it read before a failure, and hands the failure back', async () => {
    const { fake } = access((path) =>
      path === '/repos/acme/web/issues/1'
        ? { status: 200, body: node('acme/web', 1) }
        : { status: 500, body: { message: 'boom' } },
    )

    const result = await fetchGithubStatuses(fake, [
      { externalId: 'acme/web#1', checkedAt: null },
      { externalId: 'acme/web#2', checkedAt: null },
    ])

    expect(result.reports).toEqual([
      { externalId: 'acme/web#1', status: 'todo', statusName: 'open' },
    ])
    expect(result.checked).toEqual(['acme/web#1'])
    expect(result.error).toBeDefined()
  })

  // GitHub refuses to search a repository that was renamed or moved (422);
  // its issues still answer by themselves, through the move
  it('asks one by one about the issues of repositories the search refuses', async () => {
    const { fake, paths } = access((path) => {
      if (path.startsWith('/search/'))
        return { status: 422, body: { message: 'Validation Failed' } }
      if (path === '/repos/acme/web/issues/1') {
        return { status: 301, body: { url: 'https://api.github.com/repositories/42/issues/1' } }
      }
      if (path === '/repositories/42/issues/1') {
        return { status: 200, body: node('new/web', 1, { state: 'closed' }) }
      }
      return { status: 404 }
    })

    const result = await fetchGithubStatuses(fake, [{ externalId: 'acme/web#1', checkedAt: AT }])

    expect(paths.slice(1)).toEqual(['/repos/acme/web/issues/1', '/repositories/42/issues/1'])
    expect(result).toEqual({
      reports: [{ externalId: 'acme/web#1', status: 'done', statusName: 'closed' }],
      checked: ['acme/web#1'],
    })
  })

  it('keeps a deleted issue’s last state, and counts it checked', async () => {
    const { fake } = access(() => ({ status: 404 }))
    expect(
      await fetchGithubStatuses(fake, [{ externalId: 'acme/web#7', checkedAt: null }]),
    ).toEqual({ reports: [], checked: ['acme/web#7'] })
  })
})
