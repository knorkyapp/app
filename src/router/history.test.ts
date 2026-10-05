import { describe, it, expect, vi, afterEach } from 'vitest'

let desktop = false
vi.mock('@/storage', () => ({ isTauri: () => desktop }))

import { appHistory } from './history'

describe('appHistory', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  /** The web app's server answers every path with the app, so addresses are real paths. */
  it('uses real paths on the web', () => {
    desktop = false
    window.history.replaceState(null, '', '/settings/account')

    expect(appHistory().location).toBe('/settings/account')
  })

  /** tauri:// serves files, not routes: a reload of a real path would find nothing. */
  it('keeps the # on the desktop', () => {
    desktop = true
    window.history.replaceState(null, '', '/#/settings/account')

    expect(appHistory().location).toBe('/settings/account')
    expect(appHistory().createHref('/x')).toBe('#/x')
  })
})
