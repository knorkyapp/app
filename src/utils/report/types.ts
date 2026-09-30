import type { Client, Project, Tag, Task, Workspace } from '@/domain/types'

/** Money is always per-currency; a group spanning currencies lists each. */
export interface Amount {
  currency: string
  cents: number
}

export interface ReportGroup {
  /** Stable identity within its level: an entity id, or a date/week/month key. */
  key: string
  label: string
  /** Entity colour where the dimension has one (client, project, tag). */
  color: string | null
  ms: number
  billableMs: number
  amounts: Amount[]
  entryCount: number
  /** Empty at the leaf level. */
  children: ReportGroup[]
}

export type ReportTotals = Omit<ReportGroup, 'key' | 'label' | 'color' | 'children'>

export interface ReportResult {
  groups: ReportGroup[]
  totals: ReportTotals
  /** Entries in range that no group could claim. Usually 0; surfaced when not. */
  unresolvedCount: number
}

/** Everything the engine needs to know about one entry's task. */
export interface EntryMeta {
  task: Task
  project: Project | null
  client: Client | null
  workspace: Workspace | null
  tags: Tag[]
  billable: boolean
  /** The linked issue's identifier (e.g. a Linear/GitHub id), or null if
   *  the task has no linked issue. */
  identifier: string | null
}
