import { expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useCommandRegistry } from './useKeymap'

const world = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock('@/storage', async (original) => ({
  ...(await original<typeof import('@/storage')>()),
  isTauri: () => true,
}))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string) => void world.calls.push(cmd),
}))
vi.mock('@/notes/pendingBodies', () => ({
  flushAllNotes: async () => void world.calls.push('notes saved here'),
}))

// As from the menu: `tray::quit` asks the window to save its notes.
it('the quit command goes to the desktop at once', async () => {
  setActivePinia(createPinia())
  let run: (id: string) => void = () => {}
  const Host = defineComponent({
    setup() {
      run = useCommandRegistry().run
      return () => h('div')
    },
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { template: '<div />' } }],
  })
  const wrapper = mount(Host, { global: { plugins: [router] } })
  run('app.quit')
  await vi.waitFor(() => expect(world.calls).toEqual(['quit_app']))
  wrapper.unmount()
})
