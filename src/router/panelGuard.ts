import type { RouteLocationNormalized, RouteLocationRaw, Router } from 'vue-router'
import { resolvePanel } from '@/panels/registry'

/**
 * Keeps an open panel open across navigation. Pure so it can be tested without
 * a router: returns `true` to allow, or a replacement location.
 */
export function panelRedirect(
  to: RouteLocationNormalized,
  from: RouteLocationNormalized,
): true | RouteLocationRaw {
  const open = typeof from.query.panel === 'string' ? from.query.panel : null
  if (!open) return true
  // A same-path navigation IS the page stating its query — closing the panel
  // happens exactly this way, so re-adding the param here would make the panel
  // impossible to close.
  if (to.path === from.path) return true
  // The panel and its full-screen page must never show at once.
  if (to.path === resolvePanel(open)?.fullRoute) return true
  if (to.query.panel === open) return true
  // No `replace` here: a guard-returned redirect aborts the original navigation
  // rather than completing it, so exactly one history entry is pushed either
  // way. Adding `replace` would instead overwrite the *previous* entry on every
  // redirected navigation, making Back skip over pages the user actually visited.
  return { path: to.path, query: { ...to.query, panel: open }, hash: to.hash }
}

export function installPanelGuard(router: Router): void {
  router.beforeEach((to, from) => panelRedirect(to, from))
}
