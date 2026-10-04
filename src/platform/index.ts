import { isTauri } from '@/storage'
import type { SyncBackend } from './syncBackend'

let backend: Promise<SyncBackend> | null = null

/**
 * The platform's sign-in and sync. Loaded lazily, so a build only pulls in
 * what it runs: the desktop its Rust commands, the web app the PowerSync
 * browser SDK.
 */
export function getSyncBackend(): Promise<SyncBackend> {
  backend ??= isTauri()
    ? import('./desktopSyncBackend').then((m) => m.createDesktopSyncBackend())
    : import('./webSyncBackend').then((m) => m.createWebSyncBackend())
  return backend
}

/** Test-only: replace or reset the backend. */
export function __setSyncBackend(next: SyncBackend | null): void {
  backend = next ? Promise.resolve(next) : null
}
