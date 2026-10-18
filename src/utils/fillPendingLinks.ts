// Fills in issue links that were stored with the tracker's own id only.
//
// A Super Productivity import made before Linear or GitHub was connected keeps
// each issue's id and waits. Once the tracker can be asked, this looks every
// waiting link up and stores its readable identifier and URL.

import type { Repository } from '@/storage/Repository'
import type { LinkResolver } from './superProductivityImport'
import { createLogger } from '@/utils/log'

const log = createLogger('issues')

export interface FillSummary {
  /** links that now have their identifier and url */
  filled: number
  /** links still waiting: tracker not connected, offline, or issue deleted */
  waiting: number
}

/**
 * Look up every waiting link once. One at a time, on purpose: a backup can
 * hold hundreds of issues, and the resolver stops asking a tracker after it
 * refuses the token or limits the rate.
 */
export async function fillPendingLinks(
  repo: Repository,
  resolveLink: LinkResolver,
): Promise<FillSummary> {
  const waitingLinks = (await repo.listTaskLinks()).filter((l) => l.identifier === null)
  let filled = 0
  for (const link of waitingLinks) {
    const found = await resolveLink({
      taskKey: link.taskId,
      source: link.source,
      externalId: link.externalId,
    })
    // A deleted issue keeps waiting: unlinking the task is the user's call.
    if (!found || found === 'gone') continue
    try {
      await repo.setTaskLinkDetails(link.source, link.externalId, found)
      filled++
    } catch (err) {
      // the link was removed meanwhile, or the tracker sent a non-https url
      log.warn(`could not fill in ${link.source} issue ${link.externalId}`, err)
    }
  }
  return { filled, waiting: waitingLinks.length - filled }
}
