import { settingsPersistence } from '@/utils/settingsPersistence'
import { integrationsChanged } from '@/integrations/revision'

/** Not a secret — unlike the token, the repo list is ordinary configuration and
 *  lives beside the rest of the settings. */
export const GITHUB_REPOS_KEY = 'integrations.githubRepos'

// GitHub's own rule for both halves: letters, digits, dot, dash, underscore.
// Anything else cannot name a repository, and letting it through would put
// unescapable junk into a search qualifier.
const REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/

export interface ParsedRepos {
  repos: string[]
  /** Entries that are not `owner/repo` — reported rather than silently dropped. */
  invalid: string[]
}

/** Read the settings field: one `owner/repo` per line or comma. Duplicates are
 *  collapsed (a repeated `repo:` qualifier only widens the query with itself),
 *  and order is the order typed. */
export function parseRepos(raw: string): ParsedRepos {
  const repos: string[] = []
  const invalid: string[] = []
  for (const entry of raw.split(/[\s,]+/)) {
    const trimmed = entry
      .trim()
      .replace(/^https:\/\/github\.com\//, '')
      .replace(/\/$/, '')
    if (!trimmed) continue
    if (!REPO_PATTERN.test(trimmed)) invalid.push(trimmed)
    else if (!repos.includes(trimmed)) repos.push(trimmed)
  }
  return { repos, invalid }
}

/** What is stored may have been written by an older build, hand-edited, or never
 *  written at all — anything that is not a list of valid repos reads as none. */
export async function loadRepos(): Promise<string[]> {
  const stored = await settingsPersistence.get<unknown>(GITHUB_REPOS_KEY)
  if (!Array.isArray(stored)) return []
  return stored.filter((r): r is string => typeof r === 'string' && REPO_PATTERN.test(r))
}

export async function saveRepos(repos: string[]): Promise<void> {
  await settingsPersistence.set(GITHUB_REPOS_KEY, repos)
  // The scope is half of GitHub's configuration: changing it both connects the
  // provider (from empty) and invalidates every result already on screen.
  integrationsChanged()
}
