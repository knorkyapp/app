import type { RouteLocationNormalized, RouteLocationRaw, Router } from 'vue-router'

/**
 * History entries for overlays (drawers), so the browser's Back button closes
 * an open drawer instead of leaving the page under it — what a phone user
 * expects.
 *
 * Opening pushes one entry at the same address, copying the router's state
 * (same position), so vue-router reads popping it as a no-op on the current
 * page. Closing any other way takes the entry back out. Following a link from
 * inside a drawer replaces the entry (see `overlayRedirect`), so Back from the
 * new page returns to the page under the drawer, with no dead step between.
 */

/** Tokens of the overlays whose entry is live. A token in history but not here is spent. */
const live = new Set<number>()
let nextToken = 0

function currentToken(): unknown {
  return (window.history.state as { overlay?: unknown } | null)?.overlay
}

/** Pushes an overlay's entry; returns its token. */
export function pushOverlayEntry(): number {
  const token = ++nextToken
  window.history.pushState({ ...window.history.state, overlay: token }, '')
  live.add(token)
  return token
}

/** The overlay closed on its own: take its entry out, if it is still on top. */
export function dropOverlayEntry(token: number): void {
  if (!live.delete(token)) return
  if (currentToken() === token) window.history.back()
}

/** The entry stays, spent: for leaving the overlay by a navigation that replaces it. */
export function releaseOverlayEntry(token: number): void {
  live.delete(token)
}

/** Whether Back has popped this overlay's entry; spends it if so. */
export function overlayEntryPopped(token: number): boolean {
  if (!live.has(token) || currentToken() === token) return false
  live.delete(token)
  return true
}

/**
 * A navigation started while a live overlay entry is on top replaces that
 * entry instead of pushing past it. Pure apart from the module's own state, so
 * it can be tested without a router.
 */
export function overlayRedirect(to: RouteLocationNormalized): true | RouteLocationRaw {
  const token = currentToken()
  if (typeof token !== 'number' || !live.has(token)) return true
  live.delete(token) // spent: the second pass through the guards lets it through
  return { path: to.path, query: to.query, hash: to.hash, replace: true }
}

export function installOverlayGuard(router: Router): void {
  router.beforeEach((to) => overlayRedirect(to))
}
