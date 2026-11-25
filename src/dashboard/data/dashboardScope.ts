import { inject, provide, type InjectionKey, type Ref } from 'vue'
import type { TimeEntry } from '@/domain/types'
import type { MetaIndex } from '@/utils/report/meta'
import { projectInScope, type ReportScope } from '@/utils/reportScope'

// The dashboard page's filter: the workspace, client and project of the
// Reports page's boxes. Every widget on the page narrows to it, on top of its
// own filter.

const KEY: InjectionKey<Ref<ReportScope>> = Symbol('dashboardScope')

/** The page sets the filter its widgets read. */
export function provideDashboardScope(scope: Ref<ReportScope>): void {
  provide(KEY, scope)
}

/** The page's filter; null outside the dashboard (a client's page). */
export function useDashboardScope(): Ref<ReportScope> | null {
  return inject(KEY, null)
}

const isAll = (s: ReportScope) => !s.workspaceId && !s.clientId && !s.projectId

/**
 * The entries whose time counts under the scope, as on the Reports page
 * (projectInScope). An entry whose task no longer resolves to a project
 * cannot be placed, so it counts only under "All".
 */
export function filterByScope(
  entries: TimeEntry[],
  scope: ReportScope,
  index: MetaIndex,
): TimeEntry[] {
  if (isAll(scope)) return entries
  return entries.filter((e) => projectInScope(scope, index.of(e.taskId)?.project ?? undefined))
}
