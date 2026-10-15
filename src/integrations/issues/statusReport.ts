import type { IssueStatus } from '@/storage/Repository'

/** One issue's state, as a status sync read it from its tracker. */
export interface StatusReport {
  externalId: string
  status: IssueStatus
  /** the tracker's own name for it; see `ExternalIssue.stateName` */
  statusName: string | null
}
