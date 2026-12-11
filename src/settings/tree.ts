// Navigation tree for the Settings page. Two levels; parent nodes are real
// pages with their own settings. Routes are flat (`/settings/<id>`) — the
// nesting here is presentation only, so no page has to double as a layout.

import { featureEnabled, type Feature } from '@/config/features'

export interface SettingNode {
  id: string
  path: string
  labelKey: string
  children?: SettingNode[]
  /** Rendered only under Tauri — hidden in the tree and search on web, where
   *  the section can't actually work (see SettingEntry.desktopOnly). */
  desktopOnly?: boolean
  /** Only while this feature is switched on (src/config/features.ts). */
  feature?: Feature
}

const node = (
  id: string,
  labelKey: string,
  children?: SettingNode[],
  only: { desktopOnly?: boolean; feature?: Feature } = {},
): SettingNode => ({
  id,
  path: `/settings/${id}`,
  labelKey,
  ...(children ? { children } : {}),
  ...(only.desktopOnly ? { desktopOnly: true } : {}),
  ...(only.feature ? { feature: only.feature } : {}),
})

// The invoicing tools keep their keys in the OS keychain and are called
// straight from the app, so they need the desktop.
const DESKTOP = { desktopOnly: true }
const INVOICING = { desktopOnly: true, feature: 'invoiceTools' as const }

export const SETTINGS_TREE: SettingNode[] = [
  // First, because it is the one section about the person rather than the app.
  node('account', 'settings.account', [node('sync', 'settings.nav.sync')]),
  // MCP lets an AI assistant work with your data; the AI chat runs inside the app.
  node('ai', 'settings.nav.ai', [
    node('mcp', 'settings.nav.mcp'),
    node('ai-chat', 'settings.nav.aiChat'),
  ]),
  node('api', 'settings.nav.api'),
  node('appearance', 'settings.appearance'),
  node('general', 'settings.nav.general', [
    node('datetime', 'settings.nav.datetime'),
    node('sounds', 'settings.nav.sounds'),
  ]),
  // Tracking, tasks and clients each have a switch or a few: one page, in
  // groups. Breaks work everywhere; idle detection, which needs the OS's idle
  // time, only on the desktop (its rows are left off on the web).
  node('tracking', 'settings.nav.tracking', [
    node('workspaces', 'nav.workspaces'),
    node('tags', 'tags.title'),
  ]),
  // One section per service. On web, Linear and GitHub keep their tokens in
  // the account; the invoicing tools need the desktop.
  node('integrations', 'settings.nav.integrations', [
    node('linear', 'integrations.linear'),
    node('github', 'integrations.github'),
    node('lexware', 'integrations.lexware', undefined, DESKTOP),
    node('sevdesk', 'integrations.sevdesk', undefined, INVOICING),
    node('easybill', 'integrations.easybill', undefined, INVOICING),
  ]),
  node('keymap', 'keymap.title'),
  node('data', 'settings.nav.data', [
    // Writes to a user-chosen folder through Rust; on web there is no filesystem
    // to write to, so the whole section is desktop-only.
    node('backup', 'settings.backup', undefined, DESKTOP),
    node('import', 'settings.import'),
    node('danger', 'settings.dangerZone'),
  ]),
]

/**
 * The section shown when the user opens /settings.
 *
 * Deliberately not the first node in the tree: Account is first because it is
 * the one section about the person rather than the app, but Appearance is what
 * people actually open Settings for.
 */
export const DEFAULT_SETTINGS_PATH = '/settings/appearance'

/** Whether a section is shown here: on the desktop, and with its feature on. */
export function nodeAvailable(n: SettingNode, desktop: boolean): boolean {
  if (n.desktopOnly && !desktop) return false
  return !n.feature || featureEnabled(n.feature)
}

/** The sections under a parent that are shown here, for its page to list. */
export function availableChildren(parentId: string, desktop: boolean): SettingNode[] {
  const parent = SETTINGS_TREE.find((n) => n.id === parentId)
  return (parent?.children ?? []).filter((n) => nodeAvailable(n, desktop))
}

function walk(nodes: SettingNode[], trail: SettingNode[], path: string): SettingNode[] | null {
  for (const n of nodes) {
    const next = [...trail, n]
    if (n.path === path) return next
    const found = n.children ? walk(n.children, next, path) : null
    if (found) return found
  }
  return null
}

/** Root-to-node ancestry for a route path; empty when the path is unknown. */
export function trailForPath(path: string): SettingNode[] {
  return walk(SETTINGS_TREE, [], path) ?? []
}

export function findNodeByPath(path: string): SettingNode | null {
  const trail = trailForPath(path)
  return trail.length ? trail[trail.length - 1] : null
}
