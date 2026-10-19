import type { GithubAccess } from './githubAccess'
import {
  execute,
  type GithubNode,
  parseIssueKey,
  repoOf,
  REPOS_PER_QUERY,
  repoScope,
  searchPath,
  toIssue,
} from './githubProvider'
import type { StatusReport } from './statusReport'
import { IssueApiError } from './types'

/** One linked GitHub issue to check, and when this device last did. */
export interface GithubStatusQuery {
  /** `owner/repo#123` */
  externalId: string
  /** ISO time of the last check that answered for it; null for never */
  checkedAt: string | null
}

export interface GithubStatusResult {
  reports: StatusReport[]
  /** the issues answered for, changed or not: their check time moves on */
  checked: string[]
  /** what stopped it part-way (a rate limit, say); what came before is kept */
  error?: unknown
}

/**
 * GitHub's search index trails a change by up to a minute or so. Each window
 * reaches this far behind the last check, so a change made just before it is
 * still caught by the next one.
 */
export const SINCE_MARGIN_MS = 10 * 60_000

export { REPOS_PER_QUERY }

/** The search answers at most 100 per page. */
const SEARCH_PAGE = 100

interface SearchAnswer {
  total_count?: number
  incomplete_results?: boolean
  items?: GithubNode[]
}

/** `/repos/{repo}/issues/{n}` answers for pull requests too. */
async function fetchOne(
  access: GithubAccess,
  externalId: string,
  signal?: AbortSignal,
): Promise<StatusReport | null | 'gone'> {
  const key = parseIssueKey(externalId)
  if (!key) return 'gone'
  const node = await execute<GithubNode>(
    access,
    `/repos/${key.repo}/issues/${key.number}`,
    signal,
    {
      missingAsNull: true,
    },
  )
  if (!node) return 'gone'
  return report(node, key.repo)
}

function report(node: GithubNode, repo: string): StatusReport | null {
  const issue = toIssue(node, repo)
  return issue.status
    ? { externalId: issue.externalId, status: issue.status, statusName: issue.stateName }
    : null
}

/**
 * The states of linked GitHub issues, in as few requests as GitHub allows.
 *
 * GitHub has no "these issues by number" query, but its search can say what
 * changed: one `updated:>=` search per five repositories returns every issue
 * touched since the oldest of the last checks — a state change touches it —
 * and an issue it does not return has not changed. Only an issue never
 * checked on this device is asked about by itself, once. When more changed
 * than one page shows, the rest are asked about one by one rather than
 * guessed unchanged.
 */
export async function fetchGithubStatuses(
  access: GithubAccess,
  queries: GithubStatusQuery[],
  signal?: AbortSignal,
): Promise<GithubStatusResult> {
  const reports: StatusReport[] = []
  const checked: string[] = []
  const single: string[] = []

  // the known ones, by repository, each with the window it needs
  const byRepo = new Map<string, GithubStatusQuery[]>()
  for (const q of queries) {
    const key = parseIssueKey(q.externalId)
    if (!key) continue
    if (q.checkedAt === null) {
      single.push(q.externalId)
      continue
    }
    byRepo.set(key.repo, [...(byRepo.get(key.repo) ?? []), q])
  }

  try {
    await searchChanged(access, byRepo, reports, checked, single, signal)
    for (const id of single) {
      const r = await fetchOne(access, id, signal)
      // a deleted issue (or one the token cannot see) keeps its last state, as
      // Linear's does; checked all the same, so it is not asked about by
      // itself again: the next window's search covers it
      checked.push(id)
      if (r && r !== 'gone') reports.push(r)
    }
  } catch (error) {
    return { reports, checked, error }
  }
  return { reports, checked }
}

const REFUSED = Symbol('refused')

/** GitHub refuses (422) a search naming a repository it cannot search: one
 *  renamed or moved since it was configured, or one the token lost. Its
 *  issues can still be asked about one by one, through the move. */
async function searchGroup(
  access: GithubAccess,
  query: string,
  signal?: AbortSignal,
): Promise<SearchAnswer | null | typeof REFUSED> {
  try {
    return await execute<SearchAnswer>(access, searchPath(query, true, SEARCH_PAGE), signal)
  } catch (err) {
    if (err instanceof IssueApiError && err.status === 422) return REFUSED
    throw err
  }
}

/** One `updated:>=` search per group of repositories. An issue the search may
 *  have left out is added to `single`, to be asked about by itself. */
async function searchChanged(
  access: GithubAccess,
  byRepo: Map<string, GithubStatusQuery[]>,
  reports: StatusReport[],
  checked: string[],
  single: string[],
  signal?: AbortSignal,
): Promise<void> {
  const repos = [...byRepo.keys()]
  for (let i = 0; i < repos.length; i += REPOS_PER_QUERY) {
    const group = repos.slice(i, i + REPOS_PER_QUERY)
    const members = group.flatMap((r) => byRepo.get(r) ?? [])
    const oldest = Math.min(...members.map((m) => Date.parse(m.checkedAt ?? '') || 0))
    // GitHub's own form, to the second: YYYY-MM-DDTHH:MM:SSZ
    const since = new Date(Math.max(0, oldest - SINCE_MARGIN_MS))
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z')
    const wanted = new Set(members.map((m) => m.externalId))
    const answer = await searchGroup(access, `${repoScope(group)} updated:>=${since}`, signal)
    if (answer === REFUSED) {
      single.push(...wanted)
      continue
    }
    const items = answer?.items ?? []
    const found = new Set<string>()
    for (const node of items) {
      // the configured spelling, which the stored key carries; GitHub
      // answers with the repository's canonical case
      const owner = repoOf(node)?.toLowerCase()
      const repo = group.find((r) => r.toLowerCase() === owner)
      if (!repo) continue
      const r = report(node, repo)
      if (!r || !wanted.has(r.externalId)) continue
      found.add(r.externalId)
      reports.push(r)
    }
    const complete = !answer?.incomplete_results && (answer?.total_count ?? 0) <= items.length
    for (const id of wanted) {
      if (found.has(id) || complete) checked.push(id)
      else single.push(id)
    }
  }
}
