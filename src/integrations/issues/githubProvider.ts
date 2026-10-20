import {
  type ExternalIssue,
  IssueApiError,
  type IssueKind,
  type IssueProvider,
  type SuggestOptions,
  type TokenCheck,
} from './types'
import { loadRepos } from './githubRepos'
import { type Transport, type TransportResponse, tauriTransport } from '@/integrations/transport'
import {
  GITHUB_ACCOUNT,
  GITHUB_ENDPOINT,
  githubAccess,
  githubHeaders,
  type GithubAccess,
} from './githubAccess'
import { APP_NAME } from '@/config/app'
import { githubState, githubStatus } from './issueStatus'

export { GITHUB_ACCOUNT, GITHUB_ENDPOINT }
/**
 * The classic token form, with the scope it needs already ticked.
 *
 * Deliberately not the fine-grained form: a fine-grained token is bound to the
 * single resource owner chosen when it is created, so it cannot see a repository
 * owned by another person's account at all — and GitHub documents that outside
 * collaborators must use a classic token for organization repositories. Tracking
 * work on someone else's repository is the ordinary case here, and a token that
 * silently cannot see it looks like the app is broken.
 */
export const GITHUB_TOKEN_URL = `https://github.com/settings/tokens/new?scopes=repo&description=${encodeURIComponent(APP_NAME)}`

// Both search calls ask for the same page size Linear does, so the two lists
// feel the same length.
const PAGE_SIZE = 25

/** What a GitHub search hit and a single issue both carry. */
export interface GithubNode {
  number: number
  title: string
  html_url: string
  /** 'open' | 'closed' — the machine value, not a display name */
  state: string
  /** why a closed issue was closed: 'completed', 'not_planned', 'duplicate' */
  state_reason?: string | null
  draft?: boolean
  /** present only on pull requests; that is how the two are told apart */
  pull_request?: { merged_at: string | null } | null
  /** https://api.github.com/repos/{owner}/{repo} */
  repository_url?: string
  /** the timeline's nodes carry their repository whole, not as a URL */
  repository?: { full_name: string } | null
  body?: string | null
  updated_at?: string | null
  assignee?: { login: string } | null
  assignees?: { login: string }[] | null
  labels?: ({ name: string } | string)[] | null
}

/** One entry of an issue's timeline: only cross-references are read. */
interface TimelineEvent {
  event: string
  source?: { type?: string; issue?: GithubNode }
}

/** `owner/repo#123` — the externalId. Stable, unambiguous, and enough on its own
 *  to fetch the issue again later, which GitHub's numeric node id is not. */
function issueKey(repo: string, number: number): string {
  return `${repo}#${number}`
}

const KEY_PATTERN = /^([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#(\d+)$/

export function parseIssueKey(key: string): { repo: string; number: string } | null {
  const match = KEY_PATTERN.exec(key)
  return match ? { repo: match[1], number: match[2] } : null
}

/** The owning repository, read off whichever URL the payload carries. */
export function repoOf(node: GithubNode): string | null {
  if (node.repository?.full_name) return node.repository.full_name
  const api = /\/repos\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)$/.exec(node.repository_url ?? '')
  if (api) return api[1]
  const html = /^https:\/\/[^/]+\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)\/(?:issues|pull)\//.exec(
    node.html_url ?? '',
  )
  return html ? html[1] : null
}

function kindOf(node: GithubNode): IssueKind {
  return node.pull_request ? 'pull' : 'issue'
}

export function toIssue(node: GithubNode, repo: string): ExternalIssue {
  return {
    source: 'github',
    externalId: issueKey(repo, node.number),
    // just the repo name: `owner/repo#123` does not fit a 280px panel row, and
    // the owner is rarely what distinguishes two issues on screen
    identifier: `${repo.split('/')[1]}#${node.number}`,
    title: node.title,
    url: node.html_url,
    // GitHub's state is a machine value, so unlike Linear's workspace-defined
    // names it is ours to word: the screen translates it (useIssueStateLabel).
    // Merged and draft are states users think in even though the API keeps
    // them in separate fields.
    stateName: githubState(node),
    status: githubStatus(node),
    kind: kindOf(node),
  }
}

/** Search hits that carry no resolvable repository are dropped: without one
 *  there is no externalId to store and no way to fetch the issue again, so the
 *  row could not be added as a task anyway. Real payloads always have one. */
function toIssues(nodes: GithubNode[]): ExternalIssue[] {
  const out: ExternalIssue[] = []
  for (const node of nodes) {
    const repo = repoOf(node)
    if (repo) out.push(toIssue(node, repo))
  }
  return out
}

/** Seconds until the limit lifts. GitHub says it two ways and neither is always
 *  present: `retry-after` is already a delta, `x-ratelimit-reset` is an absolute
 *  Unix timestamp in *seconds* (Linear's equivalent header is in milliseconds —
 *  they are not interchangeable). Null when it says neither, because inventing a
 *  number would be a lie the app has no basis for. */
function retryDelay(response: { headers: { get(name: string): string | null } }): number | null {
  const after = response.headers.get('retry-after')
  if (after !== null && Number.isFinite(Number(after)))
    return Math.max(0, Math.round(Number(after)))
  const reset = response.headers.get('x-ratelimit-reset')
  if (reset === null || !Number.isFinite(Number(reset))) return null
  return Math.max(0, Math.round(Number(reset) - Date.now() / 1000))
}

/** A 403 is GitHub's answer to both "your token may not" and "you have asked too
 *  often" — the rate-limit headers are what tell them apart. */
function isRateLimited(response: {
  status: number
  headers: { get(name: string): string | null }
}): boolean {
  if (response.status === 429) return true
  return (
    response.status === 403 &&
    (response.headers.get('retry-after') !== null ||
      response.headers.get('x-ratelimit-remaining') === '0')
  )
}

interface ExecuteOptions {
  /** 404/410 answers with null instead of throwing — used by `get`, where a
   *  deleted issue is an answer rather than a failure. */
  missingAsNull?: boolean
}

/** One GET, with every failure mode GitHub can produce already normalised into
 *  an IssueApiError. Shared by search, suggest and get so a change to the
 *  rate-limit or auth handling can't drift apart. */
export async function execute<T>(
  access: GithubAccess,
  path: string,
  signal?: AbortSignal,
  options: ExecuteOptions = {},
): Promise<T | null> {
  let response = await send(access, path, signal)
  // one move followed; a second is answered as the failure it is
  const moved = await movedPath(response)
  if (moved !== null) response = await send(access, moved, signal)

  if (isRateLimited(response)) {
    throw new IssueApiError('rateLimit', 'GitHub rate limit reached', retryDelay(response))
  }
  if (response.status === 401 || response.status === 403) {
    throw new IssueApiError('auth', 'GitHub rejected the token')
  }
  if (options.missingAsNull && (response.status === 404 || response.status === 410)) return null
  if (!response.ok) {
    throw new IssueApiError('api', `GitHub returned ${response.status}`, null, response.status)
  }

  return (await response.json()) as T
}

async function send(
  access: GithubAccess,
  path: string,
  signal?: AbortSignal,
): Promise<TransportResponse> {
  try {
    return await access.get(path, signal)
  } catch (err) {
    // already in these terms: no token stored, or our server's refusal
    if (err instanceof IssueApiError) throw err
    // As with Linear: the real plugin-http transport does not throw a
    // DOMException on cancellation, so the caller-owned signal is the only
    // reliable way to tell an abort from a genuine network failure.
    if (signal?.aborted) throw err
    throw new IssueApiError('network', (err as Error).message)
  }
}

const MOVED_STATUSES = new Set([301, 302, 307, 308])

/**
 * A renamed or moved repository: GitHub answers its old name with a redirect
 * whose body names the new place (`/repositories/{id}/…`). Neither transport
 * follows redirects, since the request carries the token, so this does — only
 * to a path on GitHub's own API, never to another host.
 */
async function movedPath(response: TransportResponse): Promise<string | null> {
  if (!MOVED_STATUSES.has(response.status)) return null
  const body = (await response.json().catch(() => null)) as { url?: unknown } | null
  const url = body?.url
  if (typeof url !== 'string' || !url.startsWith(`${GITHUB_ENDPOINT}/`)) return null
  return url.slice(GITHUB_ENDPOINT.length)
}

/** One repository the stored token can reach, for the settings picker. */
export interface GithubRepoSummary {
  fullName: string
  updatedAt: string | null
  private: boolean
}

interface RepoNode {
  full_name?: string
  updated_at?: string | null
  private?: boolean
}

// A settings screen is no place to page through thousands of org repositories,
// so the sweep is capped. Sorted by last push, the useful ones are on page one;
// anything past the cap can still be typed in by hand.
const REPO_PAGE_SIZE = 100
const REPO_PAGE_LIMIT = 3

/**
 * The repositories the token can reach, most recently updated first. Not part
 * of IssueProvider: Linear has no equivalent question, because its key already
 * carries the workspace.
 *
 * `affiliation` is left at GitHub's default (owner, collaborator, organization
 * member), which is exactly "repositories I have something to do with". A
 * fine-grained token narrows this by itself, to the repositories it was granted.
 */
export async function listRepos(
  signal?: AbortSignal,
  transport?: Transport,
): Promise<GithubRepoSummary[]> {
  const access = githubAccess(transport)
  const found: GithubRepoSummary[] = []
  for (let page = 1; page <= REPO_PAGE_LIMIT; page += 1) {
    const params = new URLSearchParams({
      per_page: String(REPO_PAGE_SIZE),
      page: String(page),
      sort: 'updated',
      direction: 'desc',
    })
    const nodes = await execute<RepoNode[]>(access, `/user/repos?${params.toString()}`, signal)
    if (!nodes?.length) break
    for (const node of nodes) {
      // a repository with no full name is one we could not name in a query
      if (node.full_name) {
        found.push({
          fullName: node.full_name,
          updatedAt: node.updated_at ?? null,
          private: node.private === true,
        })
      }
    }
    // a short page is the last page — asking for the next one would be a round
    // trip for a certainly empty answer
    if (nodes.length < REPO_PAGE_SIZE) break
  }
  return found
}

/**
 * Whether the stored token can actually read this repository.
 *
 * `listRepos` is not the whole truth: it answers "repositories I have something
 * to do with", and a token can often read more than that (any public one) or
 * less (a fine-grained token sees only its own resource owner). So a repository
 * typed in by hand gets asked about directly, rather than assumed present
 * because it exists on the web.
 *
 * False means GitHub says no such repository *for this token*. Anything else —
 * a rejected token, a rate limit — throws, because "cannot tell" is not "no".
 */
export async function canAccessRepo(
  fullName: string,
  signal?: AbortSignal,
  transport?: Transport,
): Promise<boolean> {
  // Re-checked here rather than trusted: this value reaches a URL path, and the
  // callers parse it from something the user typed.
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(fullName)) return false
  const found = await execute<{ full_name?: string }>(
    githubAccess(transport),
    `/repos/${fullName}`,
    signal,
    {
      missingAsNull: true,
    },
  )
  return found !== null
}

/** The repo scope, as search qualifiers: "any of the repositories I
 *  configured". With `advanced_search` a space between two `repo:` terms is
 *  an AND — no issue is in two repositories — so more than one is spelled
 *  out as an OR group. */
/**
 * GitHub allows five AND/OR/NOT operators per query. Five `repo:` terms take
 * four ORs, which leaves one for the AND joining them to the rest of the
 * query, should GitHub count an implicit one.
 */
export const REPOS_PER_QUERY = 5

/** The repositories in groups small enough for one query each. */
export function repoGroups(repos: string[]): string[][] {
  const groups: string[][] = []
  for (let i = 0; i < repos.length; i += REPOS_PER_QUERY) {
    groups.push(repos.slice(i, i + REPOS_PER_QUERY))
  }
  return groups
}

export function repoScope(repos: string[]): string {
  const terms = repos.map((r) => `repo:${r}`)
  return terms.length > 1 ? `(${terms.join(' OR ')})` : terms.join('')
}

export function searchPath(q: string, sorted: boolean, perPage = PAGE_SIZE): string {
  const params = new URLSearchParams({
    q,
    per_page: String(perPage),
    // GitHub's issue search moved to the advanced syntax in 2025; asking for it
    // explicitly keeps this on the supported path rather than a legacy default.
    advanced_search: 'true',
  })
  if (sorted) {
    params.set('sort', 'updated')
    params.set('order', 'desc')
  }
  return `/search/issues?${params.toString()}`
}

/** GitHub with the token the desktop keychain holds, else the one kept in
 *  the account — in the browser, only that one. A `transport` given means the
 *  keychain path over it. */
export function createGithubProvider(transport?: Transport): IssueProvider {
  return createGithubProviderOver(githubAccess(transport))
}

export function createGithubProviderOver(access: GithubAccess): IssueProvider {
  /** One search per group of repositories, at the same time; their hits together. */
  async function searchEach(
    repos: string[],
    path: (scope: string) => string,
    signal?: AbortSignal,
  ): Promise<GithubNode[]> {
    const answers = await Promise.all(
      repoGroups(repos).map((group) =>
        execute<{ items?: GithubNode[] }>(access, path(repoScope(group)), signal),
      ),
    )
    return answers.flatMap((a) => a?.items ?? [])
  }

  return {
    id: 'github',

    // Both halves are required: a token with no repositories has nothing to
    // search, and searching all of GitHub instead would be a different feature.
    // Which half is missing is the caller's to report — saving a token and then
    // being told to connect GitHub is not a diagnosis anyone can act on.
    async configuration() {
      if (!(await access.hasKey())) return 'noToken'
      return (await loadRepos()).length === 0 ? 'noScope' : 'ready'
    },

    async search(query: string, signal?: AbortSignal) {
      const repos = await loadRepos()
      if (repos.length === 0) return []
      // The term goes in unquoted so a user's own qualifiers ("label:bug",
      // "author:dana") still work — the box searches GitHub, not a substring.
      return toIssues(
        await searchEach(repos, (scope) => searchPath(`${query} ${scope}`, false), signal),
      )
    },

    async suggest(options: SuggestOptions, signal?: AbortSignal) {
      const repos = await loadRepos()
      if (repos.length === 0) return []
      const filters: string[] = []
      // assignee:@me resolves against the token's own user, so no configured
      // username is needed — the same trick as Linear's `viewer`.
      if (options.assignedToMe) filters.push('assignee:@me')
      if (options.openOnly) filters.push('is:open')
      const nodes = await searchEach(
        repos,
        (scope) => searchPath([scope, ...filters].join(' '), true),
        signal,
      )
      // one list, latest first, as a single search would have answered
      nodes.sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
      return toIssues(nodes.slice(0, PAGE_SIZE))
    },

    // A number, not a search term: GitHub's search would happily return every
    // issue whose text contains "2343", and none of them is issue 2343. Asked
    // of each configured repository, because a bare number does not say which
    // one it belongs to — the caller picks when more than one answers.
    async resolve(reference: string, signal?: AbortSignal) {
      const number = reference.trim()
      if (!/^\d+$/.test(number)) return []
      const found: ExternalIssue[] = []
      for (const repo of await loadRepos()) {
        // the issues endpoint serves pull requests too, so one call covers both
        const node = await execute<GithubNode>(access, `/repos/${repo}/issues/${number}`, signal, {
          missingAsNull: true,
        })
        if (node) found.push(toIssue(node, repo))
      }
      return found
    },

    async pullsFor(externalId: string, signal?: AbortSignal) {
      const key = parseIssueKey(externalId)
      if (!key) return []
      // A pull request that mentions the issue ("Fixes #214", or a link to it)
      // leaves a cross-reference on the issue's timeline. One page is plenty
      // for the PRs worth offering.
      const events = await execute<TimelineEvent[]>(
        access,
        `/repos/${key.repo}/issues/${key.number}/timeline?per_page=100`,
        signal,
        { missingAsNull: true },
      )
      const found = new Map<string, ExternalIssue>()
      for (const e of events ?? []) {
        const node = e.event === 'cross-referenced' ? e.source?.issue : undefined
        if (!node?.pull_request) continue
        const repo = repoOf(node)
        if (!repo) continue
        const pull = toIssue(node, repo)
        if (!found.has(pull.externalId)) found.set(pull.externalId, pull)
      }
      return [...found.values()]
    },

    async get(externalId: string, signal?: AbortSignal) {
      const key = parseIssueKey(externalId)
      // An id that cannot name an issue names no issue — the panel's "no longer
      // exists" is a truer answer than an error offering a retry that can never
      // succeed.
      if (!key) return null
      // The issues endpoint serves pull requests too, so one call covers both.
      const node = await execute<GithubNode>(
        access,
        `/repos/${key.repo}/issues/${key.number}`,
        signal,
        { missingAsNull: true },
      )
      if (!node) return null
      return {
        ...toIssue(node, key.repo),
        description: node.body ?? null,
        // `assignees` first: GitHub is removing the singular `assignee` field,
        // which was only ever the first of this array anyway. The fallback keeps
        // working against API versions that still send it.
        assigneeName: node.assignees?.[0]?.login ?? node.assignee?.login ?? null,
        // GitHub's nearest thing to Linear's team; the detail view labels it
        // "Repository" rather than "Team" for this source.
        teamName: key.repo,
        // GitHub has no priority field — labels are where projects put one, and
        // those are already rendered.
        priorityLabel: null,
        labels: (node.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name)),
        updatedAt: node.updated_at ?? null,
      }
    },
  }
}

/** Validate a token before storing it: an unvalidated key produces a panel that
 *  silently returns nothing. Takes the token directly — it is not stored yet. */
export async function verifyToken(
  token: string,
  transport: Transport = tauriTransport,
): Promise<TokenCheck> {
  try {
    const response = await transport(`${GITHUB_ENDPOINT}/user`, {
      method: 'GET',
      headers: githubHeaders(token),
    })
    return await readUser(response)
  } catch (err) {
    return { ok: false, message: (err as Error).message }
  }
}

/** GitHub's answer to `GET /user`, as a check. */
export async function readUser(response: TransportResponse): Promise<TokenCheck> {
  if (response.status === 401 || response.status === 403) return { ok: false, reason: 'rejected' }
  if (!response.ok) return { ok: false, reason: 'unexpected' }
  const body = (await response.json()) as { login?: string } | null
  if (!body?.login) return { ok: false, reason: 'unexpected' }
  return { ok: true, name: body.login }
}
