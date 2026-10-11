import type { RouteRecordRaw } from 'vue-router'

/** Addresses that moved, kept working: bookmarks and old links land on the new place. */
export const REDIRECTS: RouteRecordRaw[] = [
  // the workspaces list is a Settings section now
  { path: '/workspaces', redirect: '/settings/workspaces' },
]
