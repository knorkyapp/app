import { describe, it, expect, beforeEach, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useUiStore } from '@/stores/ui'
import { useKeymap, useCommandRegistry } from './useKeymap'

vi.mock('@/storage', async () => {
  const actual = await vi.importActual<typeof import('@/storage')>('@/storage')
  return { ...actual, isTauri: () => false }
})

// fresh per test: a shared router would leave the route wherever the previous
// test's navigation landed, letting a later navigation assertion pass vacuously.
function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/settings', component: { template: '<div />' } },
    ],
  })
}

const Host = defineComponent({
  setup() {
    useKeymap()
    return () => h('div')
  },
})

// mounts ONLY the side-effect-free half of the split. If a future edit moves an
// onMounted (dispatcher install, etc.) into useCommandRegistry, this must fail —
// otherwise the Settings page would silently install a second dispatcher.
const RegistryOnlyHost = defineComponent({
  setup() {
    useCommandRegistry()
    return () => h('div')
  },
})

const press = (init: Partial<KeyboardEventInit> & { key: string; code: string }) =>
  new KeyboardEvent('keydown', { ...init, cancelable: true })

describe('useKeymap', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })

  it('opens the search palette on the default binding', async () => {
    const router = makeRouter()
    const wrapper = mount(Host, { global: { plugins: [router] } })
    await flushPromises()

    window.dispatchEvent(press({ key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true }))
    expect(useUiStore().searchOpen).toBe(true)
    wrapper.unmount()
  })

  it('navigates on the default binding', async () => {
    const router = makeRouter()
    const wrapper = mount(Host, { global: { plugins: [router] } })
    await flushPromises()

    window.dispatchEvent(press({ key: ',', code: 'Comma', ctrlKey: true }))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/settings')
    wrapper.unmount()
  })

  it('stops dispatching once unmounted', async () => {
    const router = makeRouter()
    const wrapper = mount(Host, { global: { plugins: [router] } })
    await flushPromises()
    wrapper.unmount()

    window.dispatchEvent(press({ key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true }))
    expect(useUiStore().searchOpen).toBe(false)
  })

  it('useCommandRegistry alone installs no dispatcher', async () => {
    const router = makeRouter()
    const wrapper = mount(RegistryOnlyHost, { global: { plugins: [router] } })
    await flushPromises()

    window.dispatchEvent(press({ key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true }))
    expect(useUiStore().searchOpen).toBe(false)
    wrapper.unmount()
  })

  it('logs rather than throwing when a command invoked through the OS-global run path rejects', async () => {
    const router = makeRouter()
    let registry: ReturnType<typeof useCommandRegistry> | null = null
    const Harness = defineComponent({
      setup() {
        registry = useCommandRegistry()
        return () => h('div')
      },
    })
    const wrapper = mount(Harness, { global: { plugins: [router] } })
    await flushPromises()

    // the global path (`syncGlobalShortcuts` → `run`) has no dispatcher in front of
    // it to filter candidates, so it must guard and handle errors on its own —
    // inject a fake rejecting command straight into the live registry to prove it.
    registry!.commands.set('test.rejects', {
      id: 'test.rejects',
      labelKey: 'cmd.test.rejects',
      run: () => Promise.reject(new Error('boom')),
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    registry!.run('test.rejects')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('test.rejects'),
      expect.any(Error),
    )
    errorSpy.mockRestore()
    wrapper.unmount()
  })
})
