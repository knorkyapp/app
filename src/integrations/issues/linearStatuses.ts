import type { LinearAccess } from './linearAccess'
import { execute } from './linearProvider'
import { linearStatus } from './issueStatus'
import type { StatusReport } from './statusReport'

// Every linked issue's state in one request: `issues` filtered to the ids the
// tasks hold, rather than one `issue(id:)` each. Only the two fields the badge
// needs, so the query's complexity stays near its node count. Archived issues
// are included: a done issue Linear archived later is still done.
const statusesQuery = (fields: string) => `
  query IssueStatuses($ids: [ID!]!, $first: Int!) {
    issues(filter: { id: { in: $ids } }, first: $first, includeArchived: true) {
      nodes { id state { name type }${fields} }
    }
  }`
const STATUSES_QUERY = statusesQuery('')
// The pages attached to each issue too: where Linear's GitHub integration puts
// the pull requests and issues it connected. A few per issue are plenty.
const WITH_ATTACHMENTS_QUERY = statusesQuery(' attachments(first: 10) { nodes { url } }')

/** Linear pages at most 250 nodes; a smaller batch keeps each query cheap. */
export const LINEAR_BATCH = 100

interface StatusNode {
  id: string
  state: { name: string; type: string } | null
  attachments?: { nodes?: { url?: string | null }[] } | null
}

/** A Linear issue's state, and with `attachments` asked for, its attached pages. */
export interface LinearStatusReport extends StatusReport {
  attachedUrls?: string[]
}

export interface LinearStatusOptions {
  /** also read the pages attached to each issue */
  attachments?: boolean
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
  options: LinearStatusOptions = {},
): Promise<LinearStatusReport[]> {
  const reports: LinearStatusReport[] = []
  const query = options.attachments ? WITH_ATTACHMENTS_QUERY : STATUSES_QUERY
  for (let i = 0; i < ids.length; i += LINEAR_BATCH) {
    const batch = ids.slice(i, i + LINEAR_BATCH)
    const data = await execute<{ issues?: { nodes?: StatusNode[] } }>(
      access,
      query,
      { ids: batch, first: batch.length },
      signal,
    )
    for (const node of data?.issues?.nodes ?? []) {
      const status = linearStatus(node.state?.type)
      if (!status) continue
      const report: LinearStatusReport = {
        externalId: node.id,
        status,
        statusName: node.state?.name ?? null,
      }
      if (options.attachments) {
        report.attachedUrls = (node.attachments?.nodes ?? [])
          .map((a) => a.url)
          .filter((u): u is string => typeof u === 'string')
      }
      reports.push(report)
    }
  }
  return reports
}
