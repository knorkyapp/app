import { afterEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { mountAttached, settle } from '@/components/ui/dialogTesting'
import { page } from '@/components/ui/menuTesting'

const world = vi.hoisted(() => ({ calls: [] as string[], saved: () => {} }))
vi.mock('@/storage', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string) => void world.calls.push(cmd),
}))
vi.mock('@/notes/quitSave', () => ({
  saveNotesBeforeQuit: () => new Promise<void>((resolve) => (world.saved = resolve)),
}))

import AppMenu from './AppMenu.vue'

enableAutoUnmount(afterEach)

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/', component: { template: '<div />' } }],
})

it('the menu quit waits for a pending save', async () => {
  const wrapper = mountAttached(AppMenu, { global: { plugins: [router] } })
  await wrapper.find('[data-test="app-menu"]').trigger('click')
  await settle()
  await page().get('[data-test="menu-quit"]').trigger('click')
  await flushPromises()
  expect(world.calls).toEqual([])
  world.saved()
  await vi.waitFor(() => expect(world.calls).toEqual(['quit_app']))
})
