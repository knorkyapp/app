import type { LinearAccess } from './linearAccess'
import { execute } from './linearProvider'
import { linearStatus } from './issueStatus'
import type { StatusReport } from './statusReport'

// Every linked issue's state in one request: `issues` filtered to the ids the
// tasks hold, rather than one `issue(id:)` each. Only the two fields the badge
// needs, so the query's complexity stays near its node count. Archived issues
// are included: a done issue Linear archived later is still done.
const STATUSES_QUERY = `
  query IssueStatuses($ids: [ID!]!, $first: Int!) {
    issues(filter: { id: { in: $ids } }, first: $first, includeArchived: true) {
      nodes { id state { name type } }
    }
  }`

/** Linear pages at most 250 nodes; a smaller batch keeps each query cheap. */
export const LINEAR_BATCH = 100

interface StatusNode {
  id: string
  state: { name: string; type: string } | null
}

/**
 * The states of these Linear issues, by their ids. An issue Linear does not
 * return (deleted, or no longer visible to the key) is left out: its last
 * known state stays, as an unanswered question changes nothing.
 */
export async function fetchLinearStatuses(
  access: LinearAccess,
  ids: string[],
  signal?: AbortSignal,
): Promise<StatusReport[]> {
  const reports: StatusReport[] = []
  for (let i = 0; i < ids.length; i += LINEAR_BATCH) {
    const batch = ids.slice(i, i + LINEAR_BATCH)
    const data = await execute<{ issues?: { nodes?: StatusNode[] } }>(
      access,
      STATUSES_QUERY,
      { ids: batch, first: batch.length },
      signal,
    )
    for (const node of data?.issues?.nodes ?? []) {
      const status = linearStatus(node.state?.type)
      if (!status) continue
      reports.push({ externalId: node.id, status, statusName: node.state?.name ?? null })
    }
  }
  return reports
}
