import { describe, it, expect, vi, afterEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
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

  it('takes its history entry out when closed another way', () => {
    const back = vi.spyOn(window.history, 'back')
    const { wrapper } = mountOverlay()
    wrapper.unmount() // the close button or the scrim
    expect(back).toHaveBeenCalledTimes(1)
  })

  it('leaves history alone after release, for leaving by navigation', () => {
    const back = vi.spyOn(window.history, 'back')
    const { wrapper, release } = mountOverlay()
    release()
    wrapper.unmount()
    expect(back).not.toHaveBeenCalled()
  })

  it('does not undo a navigation made from inside the overlay', () => {
    const { wrapper } = mountOverlay()
    window.history.pushState({}, '', '/task/t1/edit') // a link inside it was followed
    const back = vi.spyOn(window.history, 'back')
    wrapper.unmount()
    expect(back).not.toHaveBeenCalled()
  })
})
