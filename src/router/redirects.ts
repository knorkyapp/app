import type { RouteRecordRaw } from 'vue-router'

/** Addresses that moved, kept working: bookmarks and old links land on the new place. */
export const REDIRECTS: RouteRecordRaw[] = [
  // the workspaces list is a Settings section now
  { path: '/workspaces', redirect: '/settings/workspaces' },
  // settings sections merged into others when the settings became a modal
  { path: '/settings/indicators', redirect: '/settings/appearance' },
  { path: '/settings/tasks', redirect: '/settings/tracking' },
  { path: '/settings/clients', redirect: '/settings/tracking' },
  // where the sign-in server sends the browser back to (CALLBACK_PATH in
  // webSyncBackend.ts): the sign-in is finished before the app mounts, so
  // the app opens on its start page, never on an empty one
  { path: '/auth/callback', redirect: '/' },
]
