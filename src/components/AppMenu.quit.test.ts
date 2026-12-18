import { afterEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { mountAttached, settle } from '@/components/ui/dialogTesting'
import { page } from '@/components/ui/menuTesting'

const world = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock('@/storage', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string) => void world.calls.push(cmd),
}))
vi.mock('@/notes/pendingBodies', () => ({
  flushAllNotes: async () => void world.calls.push('notes saved here'),
}))

import AppMenu from './AppMenu.vue'

enableAutoUnmount(afterEach)

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/', component: { template: '<div />' } }],
})

// The desktop asks the window to save its notes before it quits
// (`tray::quit`); the menu does not wait for them a second time.
it('quits through the desktop at once, which saves the notes itself', async () => {
  const wrapper = mountAttached(AppMenu, { global: { plugins: [router] } })
  await wrapper.find('[data-test="app-menu"]').trigger('click')
  await settle()
  await page().get('[data-test="menu-quit"]').trigger('click')
  await vi.waitFor(() => expect(world.calls).toEqual(['quit_app']))
})
