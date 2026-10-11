import { describe, it, expect } from 'vitest'
import { createRouter, createMemoryHistory } from 'vue-router'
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
})
