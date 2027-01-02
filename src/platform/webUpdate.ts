import type { Router } from 'vue-router'
import { settingKey } from '@/config/app'

/**
 * Keeps an open web app tab on the version the server has.
 *
 * A deploy replaces the hashed code files (`/assets/*`), and the old ones are
 * gone. A tab opened before it still runs the old page, which loads parts of
 * itself on demand (each page is its own file): the first page it has not
 * loaded yet fails with "Failed to fetch dynamically imported module".
 *
 * Two answers, both a full page load of where the user was going:
 * - a code file that fails to load reloads the app, once;
 * - the app asks the server now and then which build it serves
 *   (`/version.json`); once that is a newer one, the next page change loads
 *   the new app instead of staying on the old one. A page change is the safe
 *   moment: nothing is half typed in it.
 *
 * Web only: the desktop app carries its own files and updates as a whole.
 */

/** This build, written into `version.json` beside it (vite.config.ts). */
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev'

const VERSION_URL = '/version.json'
const CHECK_EVERY_MS = 10 * 60 * 1000
/** A connection that never answers counts as none. */
const ANSWER_WITHIN_MS = 10_000
/** A reload for a missing file within this time of the last one would loop. */
const RELOAD_GUARD_MS = 10_000
const RELOADED_AT_KEY = settingKey('staleReloadAt')

/** The browsers' words for "a code file this page asked for is not there". */
const STALE_CHUNK = [
  'Failed to fetch dynamically imported module', // Chromium
  'error loading dynamically imported module', // Firefox
  'Importing a module script failed', // Safari
  'Unable to preload CSS', // Vite's own, for a page's stylesheet
]

export function isStaleChunkError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return STALE_CHUNK.some((words) => message.includes(words))
}

export interface UpdateEnv {
  fetchBuildId: () => Promise<string | null>
  load: (href: string) => void
  storage: Pick<Storage, 'getItem' | 'setItem'> | null
  now: () => number
}

export const browserEnv: UpdateEnv = {
  async fetchBuildId() {
    try {
      const res = await fetch(VERSION_URL, {
        cache: 'no-store',
        signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      })
      if (!res.ok) return null
      const body: unknown = await res.json()
      const id = (body as { id?: unknown } | null)?.id
      return typeof id === 'string' ? id : null
    } catch {
      return null // offline, or the server is mid-deploy: ask again later
    }
  },
  load: (href) => window.location.assign(href),
  storage: (() => {
    try {
      return window.sessionStorage
    } catch {
      return null
    }
  })(),
  now: () => Date.now(),
}

/**
 * Loads `href` fresh, unless this tab already did that a moment ago: then the
 * file is missing for another reason, and reloading again would never end.
 */
export function reloadForMissingFile(href: string, env: UpdateEnv = browserEnv): boolean {
  try {
    const last = Number(env.storage?.getItem(RELOADED_AT_KEY) ?? 0)
    if (env.now() - last < RELOAD_GUARD_MS) return false
    env.storage?.setItem(RELOADED_AT_KEY, String(env.now()))
  } catch {
    // no session storage: still reload, a loop is then possible but unlikely
  }
  env.load(href)
  return true
}

export interface WebUpdate {
  /** Asks the server for its build; true once it serves a different one. */
  check: () => Promise<boolean>
  stop: () => void
}

export function installWebUpdate(router: Router, env: UpdateEnv = browserEnv): WebUpdate {
  let newer = false

  async function check(): Promise<boolean> {
    if (newer) return true
    const id = await env.fetchBuildId()
    newer = id !== null && id !== BUILD_ID
    return newer
  }

  // A page whose code file is gone: load the app fresh at that page.
  const removeOnError = router.onError((err, to) => {
    if (isStaleChunkError(err)) reloadForMissingFile(router.resolve(to).href, env)
  })
  // Vite's own signal for a file a loaded module needed up front.
  const onPreloadError = (event: Event): void => {
    if (reloadForMissingFile(window.location.href, env)) event.preventDefault()
  }
  window.addEventListener('vite:preloadError', onPreloadError)

  // A newer build is out: the next page change loads it.
  const removeGuard = router.beforeEach((to, from) => {
    if (!newer || from.matched.length === 0) return true
    env.load(router.resolve(to).href)
    return false
  })

  const onVisible = (): void => {
    if (document.visibilityState === 'visible') void check()
  }
  document.addEventListener('visibilitychange', onVisible)
  const timer = window.setInterval(onVisible, CHECK_EVERY_MS)

  return {
    check,
    stop() {
      removeGuard()
      removeOnError()
      window.removeEventListener('vite:preloadError', onPreloadError)
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
    },
  }
}
