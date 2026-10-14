// Navigation tree for the Settings page. Two levels; parent nodes are real
// pages with their own settings. Routes are flat (`/settings/<id>`) — the
// nesting here is presentation only, so no page has to double as a layout.

export interface SettingNode {
  id: string
  path: string
  labelKey: string
  children?: SettingNode[]
  /** Rendered only under Tauri — hidden in the tree and search on web, where
   *  the section can't actually work (see SettingEntry.desktopOnly). */
  desktopOnly?: boolean
}

const node = (
  id: string,
  labelKey: string,
  children?: SettingNode[],
  desktopOnly?: boolean,
): SettingNode => ({
  id,
  path: `/settings/${id}`,
  labelKey,
  ...(children ? { children } : {}),
  ...(desktopOnly ? { desktopOnly } : {}),
})

export const SETTINGS_TREE: SettingNode[] = [
  // First, because it is the one section about the person rather than the app.
  node('account', 'settings.account'),
  node('appearance', 'settings.appearance', [node('indicators', 'settings.nav.indicators')]),
  node('general', 'settings.nav.general', [node('datetime', 'settings.nav.datetime')]),
  // Idle detection, its one setting, needs the OS's idle time: desktop only.
  node('tracking', 'settings.nav.tracking', undefined, true),
  node('tasks', 'settings.tasks', [
    node('workspaces', 'nav.workspaces'),
    node('clients', 'settings.clients'),
    node('tags', 'tags.title'),
  ]),
  // Linear and GitHub talk to Rust via @tauri-apps/plugin-http and store their
  // tokens in the OS credential store — neither exists on web, so saving fails
  // with a generic verify error rather than the intended credential-store refusal.
  node('integrations', 'settings.nav.integrations', undefined, true),
  node('keymap', 'keymap.title'),
  node('data', 'settings.nav.data', [
    // Writes to a user-chosen folder through Rust; on web there is no filesystem
    // to write to, so the whole section is desktop-only.
    node('backup', 'settings.backup', undefined, true),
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
