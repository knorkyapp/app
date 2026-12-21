import { describe, it, expect, vi, afterEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createWebHistory } from 'vue-router'
import { installOverlayGuard } from '@/router/overlayHistory'
import { useBackCloses } from './useBackCloses'

function mountOverlay(close = vi.fn()) {
  let release = () => {}
  const Overlay = defineComponent({
    setup() {
      release = useBackCloses(close).release
      return () => h('div')
    },
  })
  return { wrapper: mount(Overlay), close, release: () => release() }
}

const popped = () =>
  new Promise<void>((r) => window.addEventListener('popstate', () => r(), { once: true }))

/** One turn of the event loop: a closed overlay takes its entry out then. */
const tick = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => vi.restoreAllMocks())

describe('useBackCloses', () => {
  it('closes the overlay on Back, keeping the page under it', async () => {
    const before = window.location.href
    const { wrapper, close } = mountOverlay()
    const wait = popped()
    window.history.back()
    await wait

    expect(close).toHaveBeenCalledTimes(1)
    expect(window.location.href).toBe(before) // same page: only the overlay's entry went
    wrapper.unmount()
  })

  it('takes its history entry out when closed another way', async () => {
    const back = vi.spyOn(window.history, 'back')
    const { wrapper } = mountOverlay()
    wrapper.unmount() // the close button or the scrim
    await tick()
    expect(back).toHaveBeenCalledTimes(1)
  })

  it('closed as a navigation starts: the new page takes its entry, and Back skips nothing', async () => {
    window.history.replaceState(null, '', '/under')
    const router = createRouter({
      history: createWebHistory(),
      routes: [{ path: '/:any(.*)*', component: { render: () => null } }],
    })
    installOverlayGuard(router)
    await router.push('/under')
    const { wrapper } = mountOverlay()
    wrapper.unmount() // e.g. "Create" closes the dialog …
    await router.push('/next') // … and opens what it made
    await tick()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/next')
    const wait = popped()
    router.back()
    await wait
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/under')
  })

  it('leaves history alone after release, for leaving by navigation', async () => {
    const back = vi.spyOn(window.history, 'back')
    const { wrapper, release } = mountOverlay()
    release()
    wrapper.unmount()
    await tick()
    expect(back).not.toHaveBeenCalled()
  })

  it('does not undo a navigation made from inside the overlay', async () => {
    const { wrapper } = mountOverlay()
    window.history.pushState({}, '', '/task/t1/edit') // a link inside it was followed
    const back = vi.spyOn(window.history, 'back')
    wrapper.unmount()
    await tick()
    expect(back).not.toHaveBeenCalled()
  })
})
