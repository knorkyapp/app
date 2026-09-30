import type { Component } from 'vue'
import IssuesView from '@/components/issues/IssuesView.vue'
import ReportView from '@/components/report/ReportView.vue'

export interface PanelDefinition {
  id: string
  component: Component
  /** the route that shows this panel's content at full content width */
  fullRoute: string
  /** i18n key for the panel header shown by SidePanel */
  titleKey: string
  /** panels whose content cannot work in the browser build */
  desktopOnly?: boolean
}

export const PANEL_REGISTRY: Record<string, PanelDefinition> = {
  issues: {
    id: 'issues',
    component: IssuesView,
    fullRoute: '/issues',
    titleKey: 'issues.title',
    desktopOnly: true,
  },
  // Deliberately not desktopOnly: the report reads from the repository like any
  // other view and works unchanged in the browser build.
  report: {
    id: 'report',
    component: ReportView,
    fullRoute: '/report',
    titleKey: 'report.title',
  },
}

// Exported so the rail (RightBar.vue) repeats the registry's ids instead of
// hardcoding the literals a second time.
export const ISSUES_PANEL_ID = PANEL_REGISTRY.issues.id
export const REPORT_PANEL_ID = PANEL_REGISTRY.report.id

/** `id` comes straight from a query value, so it may be anything. */
export function resolvePanel(id: unknown): PanelDefinition | null {
  return typeof id === 'string' ? (PANEL_REGISTRY[id] ?? null) : null
}
