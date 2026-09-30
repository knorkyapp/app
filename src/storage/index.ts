import type { Repository } from './Repository'
import { createMemoryAdapter } from './memoryAdapter'

/** True when running inside the Tauri desktop shell. */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

let instance: Repository | null = null

/**
 * Resolves the process-wide repository.
 * - Desktop (Tauri): the SQLite-backed desktop adapter.
 * - Web / tests: the in-memory adapter (there is no persistent web adapter yet).
 */
export async function getRepository(): Promise<Repository> {
  if (instance) return instance
  if (isTauri()) {
    const { createDesktopAdapter } = await import('./desktopAdapter')
    instance = createDesktopAdapter()
  } else {
    instance = createMemoryAdapter()
  }
  return instance
}

/** Test-only: override or reset the singleton repository (for store/component test isolation). */
export function __setRepository(repo: Repository | null): void {
  instance = repo
}
