import { describe, it, expect, beforeEach } from 'vitest'
import { createRouter, createWebHistory, type Router } from 'vue-router'
import {
  closeSettings,
  installSettingsBackground,
  __resetSettingsBackground,
} from './settingsModal'

const page = { render: () => null }

function makeRouter(): Router {
  const router = createRouter({
    history: createWebHistory(),
    routes: [{ path: '/:any(.*)*', component: page }],
  })
  installSettingsBackground(router)
  return router
}

/** Waits for the browser's Back (a popstate) to reach the router. */
const popped = (router: Router) =>
  new Promise<void>((resolve) => {
    const stop = router.afterEach(() => {
      stop()
      resolve()
    })
  })

describe('closing the settings', () => {
  beforeEach(() => {
    __resetSettingsBackground()
    window.history.replaceState(null, '', '/')
  })

  it('goes back in history to the page under it, not a new step', async () => {
    const router = makeRouter()
    await router.push('/start')
    await router.push('/history')
    await router.push('/settings/general')
    await router.push('/settings/api')
    const back = popped(router)
    await closeSettings(router)
    await back
    expect(router.currentRoute.value.path).toBe('/history')
    // the settings are ahead now, Forward's: Back goes on to the page before
    const before = popped(router)
    router.back()
    await before
    expect(router.currentRoute.value.path).toBe('/start')
  })

  it('opened on an address of its own: closes to the start page', async () => {
    window.history.replaceState(null, '', '/settings/api')
    const router = makeRouter()
    await router.push('/settings/api')
    await closeSettings(router)
    expect(router.currentRoute.value.path).toBe('/')
  })
})
