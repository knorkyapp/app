import { defineAsyncComponent, type Component } from 'vue'
import IssuesView from '@/components/issues/IssuesView.vue'
import ReportView from '@/components/report/ReportView.vue'
import DayReviewView from '@/components/dayReview/DayReviewView.vue'
import NotesPanel from '@/components/notes/NotesPanel.vue'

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
  },
  // Neither is desktopOnly: the report reads from the repository like any other
  // view, and in the browser the issue trackers are reached through the
  // account, with the token kept on the server.
  report: {
    id: 'report',
    component: ReportView,
    fullRoute: '/reports/detailed',
    titleKey: 'report.title',
  },
  // what was worked on one day, yesterday unless `?day=` says otherwise
  'day-review': {
    id: 'day-review',
    component: DayReviewView,
    fullRoute: '/day-review',
    titleKey: 'dayReview.title',
  },
  // the notes of the selected workspace; a note opens beside the panel
  notes: {
    id: 'notes',
    component: NotesPanel,
    fullRoute: '/notes',
    titleKey: 'notes.title',
  },
  // Desktop and web: src/ai/aiKeys.ts keeps the key, and every request goes
  // through our server (aiFetch.ts). Loaded when first opened: the AI library stays out of the app's start.
  'ai-chat': {
    id: 'ai-chat',
    component: defineAsyncComponent(() => import('@/components/ai/AiChatPanel.vue')),
    fullRoute: '/ai-chat',
    titleKey: 'aiChat.title',
  },
}

// Exported so the rail (RightBar.vue) repeats the registry's ids instead of
// hardcoding the literals a second time.
export const ISSUES_PANEL_ID = PANEL_REGISTRY.issues.id
export const REPORT_PANEL_ID = PANEL_REGISTRY.report.id
export const DAY_REVIEW_PANEL_ID = PANEL_REGISTRY['day-review'].id
export const NOTES_PANEL_ID = PANEL_REGISTRY.notes.id
export const AI_CHAT_PANEL_ID = PANEL_REGISTRY['ai-chat'].id

/** `id` comes straight from a query value, so it may be anything. */
export function resolvePanel(id: unknown): PanelDefinition | null {
  return typeof id === 'string' ? (PANEL_REGISTRY[id] ?? null) : null
}
