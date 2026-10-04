import type { Repository } from './Repository'
import { createMemoryAdapter } from './memoryAdapter'

/** True when running inside the Tauri desktop shell. */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

let instance: Repository | null = null
let pending: Promise<Repository> | null = null

/**
 * Resolves the process-wide repository.
 * - Desktop (Tauri): the SQL data layer on the local SQLite file.
 * - Web, signed in: the same SQL data layer on PowerSync's browser database,
 *   synced with the account.
 * - Web signed out, and tests: the in-memory adapter — a demo that keeps
 *   nothing once the page closes.
 */
export async function getRepository(): Promise<Repository> {
  if (instance) return instance
  pending ??= open()
  instance = await pending
  return instance
}

async function open(): Promise<Repository> {
  if (isTauri()) {
    const { createDesktopAdapter } = await import('./desktopAdapter')
    return createDesktopAdapter()
  }
  const { hasStoredSession } = await import('@/sync/web/webStorage')
  if (hasStoredSession()) {
    const { createWebAdapter } = await import('./webAdapter')
    const web = await createWebAdapter()
    if (web) return web
  }
  return createMemoryAdapter()
}

/** Test-only: override or reset the singleton repository (for store/component test isolation). */
export function __setRepository(repo: Repository | null): void {
  instance = repo
  pending = null
}
