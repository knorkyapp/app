import { describe, it, expect, vi, afterEach } from 'vitest'
import { defineComponent, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { useHeightTransition } from './useHeightTransition'

/**
 * jsdom does no layout, so the host stands in for one: every rendered row is
 * 40px tall, unless an inline height was set — which is what the composable
 * writes while animating.
 */
const Host = defineComponent({
  props: { expanded: Boolean, fixed: Boolean },
  setup(props) {
    const box = ref<HTMLElement | null>(null)
    useHeightTransition(box, () => props.expanded)
    return { box }
  },
  template: `<div ref="box"><p>row</p><p v-if="expanded && !fixed">row</p></div>`,
})

function mountHost() {
  const w = mount(Host)
  const el = w.element as HTMLElement
  Object.defineProperty(el, 'offsetHeight', {
    get: () => (el.style.height ? Number.parseFloat(el.style.height) : el.children.length * 40),
  })
  return { w, el }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useHeightTransition', () => {
  it('animates from the old to the new natural height, then releases to auto', async () => {
    vi.useFakeTimers()
    const { w, el } = mountHost()

    await w.setProps({ expanded: true })
    await flushPromises()

    // one row (40) → two rows (80), clipped so the second row cannot spill out
    expect(el.style.height).toBe('80px')
    expect(el.style.overflow).toBe('hidden')
    expect(el.style.transition).toMatch(/height 220ms/)

    vi.advanceTimersByTime(300)
    expect(el.style.height).toBe('')
    expect(el.style.overflow).toBe('')
    expect(el.style.transition).toBe('')
  })

  it('animates back down when collapsing', async () => {
    vi.useFakeTimers()
    const { w, el } = mountHost()

    await w.setProps({ expanded: true })
    await flushPromises()
    vi.advanceTimersByTime(300)

    await w.setProps({ expanded: false })
    await flushPromises()
    expect(el.style.height).toBe('40px')
  })

  it('leaves the element alone when the height does not change', async () => {
    const { w, el } = mountHost()

    await w.setProps({ fixed: true })
    await w.setProps({ expanded: true })
    await flushPromises()

    expect(el.style.height).toBe('')
    expect(el.style.overflow).toBe('')
  })

  it('does not animate when the user asked for reduced motion', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    )
    const { w, el } = mountHost()

    await w.setProps({ expanded: true })
    await flushPromises()

    expect(el.style.height).toBe('')
    expect(el.style.transition).toBe('')
  })
})
