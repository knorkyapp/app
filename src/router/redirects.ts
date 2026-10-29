import type { RouteRecordRaw } from 'vue-router'

/** Addresses that moved, kept working: bookmarks and old links land on the new place. */
export const REDIRECTS: RouteRecordRaw[] = [
  // the workspaces list is a Settings section now
  { path: '/workspaces', redirect: '/settings/workspaces' },
  // where the sign-in server sends the browser back to (CALLBACK_PATH in
  // webSyncBackend.ts): the sign-in is finished before the app mounts, so
  // the app opens on its start page, never on an empty one
  { path: '/auth/callback', redirect: '/' },
]
