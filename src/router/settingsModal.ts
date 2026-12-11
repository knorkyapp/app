import { shallowRef } from 'vue'
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'

/**
 * Settings open as a modal over the page the user came from. The settings keep
 * their own addresses (`/settings/<section>`), so links, Back and deep links
 * work as before; this module remembers the last page that was not a settings
 * address, which App.vue keeps showing behind the modal, and which closing the
 * modal goes back to.
 */

const START_PATH = '/'

export function isSettingsPath(path: string): boolean {
  return path === '/settings' || path.startsWith('/settings/')
}

/** The last page outside the settings; null until one was shown. */
const background = shallowRef<RouteLocationNormalizedLoaded | null>(null)

export function settingsBackground(): RouteLocationNormalizedLoaded | null {
  return background.value
}

/** The page to show behind the settings: the one remembered, or the start page. */
export function backgroundRoute(router: Router): RouteLocationNormalizedLoaded {
  const current = router.currentRoute.value
  if (!isSettingsPath(current.path)) return current
  // opened straight on a settings address: the start page goes behind it
  return background.value ?? (router.resolve(START_PATH) as RouteLocationNormalizedLoaded)
}

/** Close the modal: back to the page under it. */
export function closeSettings(router: Router): Promise<unknown> {
  return router.push(background.value?.fullPath ?? START_PATH)
}

export function installSettingsBackground(router: Router): void {
  // a route that matches no page (the router's placeholder before its first
  // navigation) would leave nothing to show behind the modal
  const remember = (route: RouteLocationNormalizedLoaded) => {
    if (route.matched.length && !isSettingsPath(route.path)) background.value = route
  }
  remember(router.currentRoute.value)
  router.afterEach((to, _from, failure) => {
    if (!failure) remember(to)
  })
}

/** For tests: forget the remembered page. */
export function __resetSettingsBackground(): void {
  background.value = null
}
