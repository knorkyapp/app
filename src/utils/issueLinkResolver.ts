// Resolves the issues a Super Productivity import references.
//
// SP stores only the provider's own key for a linked issue (a UUID for Linear,
// a bare number for GitHub) — never the "ENG-214" identifier or the URL that
// a task link requires. Those exist only at the provider, so an import
// that wants to keep issue provenance has to fetch them.

import type { IssueSource } from '@/storage/Repository'
import { IssueApiError, type IssueProvider } from '@/integrations/issues/types'
import type { LinkResolver, PlannedLink } from './superProductivityImport'

/**
 * A LinkResolver backed by the live issue providers.
 *
 * A source is asked at most once whether it is usable, and is dropped for the
 * rest of the import as soon as it answers with something no retry can fix (an
 * unconfigured or rejected token, a rate limit) — otherwise a backup with fifty
 * Linear tasks and no token would fire fifty doomed requests. Anything else
 * (one flaky response) only costs that single lookup.
 *
 * "Not now" is null: the link is kept with its id alone and filled in later
 * (`fillPendingLinks`). Only a deleted issue answers 'gone'.
 */
export function createIssueLinkResolver(
  providers: Record<IssueSource, IssueProvider>,
): LinkResolver {
  const usable = new Map<IssueSource, Promise<boolean>>()
  const dropped = new Set<IssueSource>()

  function isUsable(source: IssueSource): Promise<boolean> {
    let check = usable.get(source)
    if (!check) {
      check = providers[source]
        .configuration()
        .then((state) => state === 'ready')
        .catch(() => false)
      usable.set(source, check)
    }
    return check
  }

  return async function resolve(link: PlannedLink) {
    if (dropped.has(link.source) || !(await isUsable(link.source))) return null
    try {
      const issue = await providers[link.source].get(link.externalId)
      // a deleted issue is an answer: the task still imports, unlinked
      return issue ? { identifier: issue.identifier, url: issue.url } : 'gone'
    } catch (err) {
      if (err instanceof IssueApiError && (err.kind === 'auth' || err.kind === 'rateLimit')) {
        dropped.add(link.source)
      }
      return null
    }
  }
}
