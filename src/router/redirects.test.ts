import { describe, it, expect } from 'vitest'
import { createRouter, createMemoryHistory, createWebHistory } from 'vue-router'
import { REDIRECTS } from './redirects'

describe('REDIRECTS', () => {
  it('opens the Workspaces settings from the old workspaces address', async () => {
    const stub = { template: '<div />' }
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/settings/workspaces', component: stub }, ...REDIRECTS],
    })
    await router.push('/workspaces')
    expect(router.currentRoute.value.path).toBe('/settings/workspaces')
  })

  it.each([
    ['/settings/indicators', '/settings/appearance'],
    ['/settings/tasks', '/settings/tracking'],
    ['/settings/clients', '/settings/tracking'],
  ])('opens %s, a merged settings section, where it went', async (from, to) => {
    const stub = { template: '<div />' }
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: to, component: stub }, ...REDIRECTS],
    })
    await router.push(from)
    expect(router.currentRoute.value.path).toBe(to)
  })
})

describe('the sign-in return address', () => {
  it('opens the start page, not an empty one, also when the address bar still holds it', async () => {
    // the browser comes back from sign-up or sign-in to /auth/callback
    window.history.replaceState(null, '', '/auth/callback?code=c&state=s')
    const home = { template: '<div>home</div>' }
    const router = createRouter({
      history: createWebHistory(),
      routes: [{ path: '/', component: home }, ...REDIRECTS],
    })
    await router.push(router.options.history.location)
    expect(router.currentRoute.value.path).toBe('/')
    window.history.replaceState(null, '', '/')
  })
})
