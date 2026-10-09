import { describe, it, expect, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useSwipe, SWIPE_DISTANCE, type SwipeActions } from './useSwipe'
import { drag } from './testing/pointer'

async function mountSwipe(actions: SwipeActions | (() => SwipeActions), enabled = true) {
  let api!: ReturnType<typeof useSwipe>
  const onClick = vi.fn()
  const wrapper = mount(
    defineComponent({
      setup() {
        const el = ref<HTMLElement | null>(null)
        api = useSwipe(el, actions, { enabled })
        return () => h('div', { ref: el, onClick }, [h('button', 'inside')])
      },
    }),
    { attachTo: document.body },
  )
  await nextTick() // VueUse binds its listeners once the element is there
  return { el: wrapper.element as HTMLElement, api, onClick, wrapper }
}

describe('useSwipe', () => {
  it('fires on a drag of the swipe distance, in a direction that has an action', async () => {
    const left = vi.fn()
    const { el } = await mountSwipe({ left })
    drag(el, { x: 300 }, { x: 300 - SWIPE_DISTANCE + 1 })
    drag(el, { x: 300 }, { x: 400 }) // right: no action
    drag(el, { y: 300 }, { y: 200 }) // up: no action
    expect(left).not.toHaveBeenCalled()
    drag(el, { x: 300 }, { x: 300 - SWIPE_DISTANCE })
    expect(left).toHaveBeenCalledTimes(1)
  })

  it('tells the directions apart by the axis that moved most', async () => {
    const left = vi.fn()
    const right = vi.fn()
    const up = vi.fn()
    const { el } = await mountSwipe({ left, right, up })
    drag(el, { x: 300, y: 300 }, { x: 360, y: 320 })
    drag(el, { x: 300, y: 300 }, { x: 290, y: 200 })
    expect(right).toHaveBeenCalledTimes(1)
    expect(up).toHaveBeenCalledTimes(1)
    expect(left).not.toHaveBeenCalled()
  })

  it('fires on a short quick flick, but not on a short slow one', async () => {
    const up = vi.fn()
    const { el } = await mountSwipe({ up })
    drag(el, { y: 500 }, { y: 480 }, 1000) // 20px in a second
    expect(up).not.toHaveBeenCalled()
    drag(el, { y: 500 }, { y: 480 }, 30) // 20px in 30ms
    expect(up).toHaveBeenCalledTimes(1)
  })

  it('follows the finger along the swipe, capped, and lets go on release', async () => {
    const { el, api } = await mountSwipe({ right: () => {} })
    const fire = (type: string, clientX: number) =>
      el.dispatchEvent(new MouseEvent(type, { clientX, buttons: 1, bubbles: true }))
    fire('pointerdown', 100)
    fire('pointermove', 120)
    expect(api.offset.value).toEqual({ x: 20, y: 0 })
    fire('pointermove', 400)
    expect(api.offset.value).toEqual({ x: 24, y: 0 })
    el.dispatchEvent(new MouseEvent('pointerup', { clientX: 400, bubbles: true }))
    await nextTick()
    expect(api.offset.value).toEqual({ x: 0, y: 0 })
  })

  it('swallows the click after a swipe, but not after a tap', async () => {
    const { el, onClick } = await mountSwipe({ left: () => {} })
    const button = el.querySelector('button')!
    drag(button, { x: 300 }, { x: 200 })
    button.click()
    expect(onClick).not.toHaveBeenCalled()
    drag(button, { x: 300 }, { x: 297 }) // a tap, give or take a wobble
    button.click()
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('leaves a scroll to the page for a sideways swipe, and takes it for a vertical one', async () => {
    expect((await mountSwipe({ left: () => {} })).el.style.touchAction).toBe('pan-y')
    expect((await mountSwipe({ up: () => {} })).el.style.touchAction).toBe('none')
  })

  it('reads the actions afresh on every swipe', async () => {
    const left = vi.fn()
    let allowed = false
    const { el } = await mountSwipe(() => (allowed ? { left } : {}))
    drag(el, { x: 300 }, { x: 200 })
    expect(left).not.toHaveBeenCalled()
    allowed = true
    drag(el, { x: 300 }, { x: 200 })
    expect(left).toHaveBeenCalledTimes(1)
  })

  it('does nothing while switched off', async () => {
    const left = vi.fn()
    const { el } = await mountSwipe({ left }, false)
    drag(el, { x: 300 }, { x: 100 })
    expect(left).not.toHaveBeenCalled()
    expect(el.style.touchAction).toBe('')
  })
})
