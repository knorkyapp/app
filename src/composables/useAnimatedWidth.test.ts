import { describe, it, expect, afterEach, vi } from 'vitest'
import { nextTick, ref, defineComponent, h, watch } from 'vue'
import { mount } from '@vue/test-utils'
import { useAnimatedWidth } from './useAnimatedWidth'

/** An element whose natural width the test sets, as layout would. */
function fakeElement(initial: number) {
  let natural = initial
  const style: Record<string, string> = { width: '', transition: '' }
  const el = {
    style,
    getBoundingClientRect: () => ({ width: style.width ? parseFloat(style.width) : natural }),
    addEventListener: vi.fn(),
  }
  return { el, setNatural: (w: number) => (natural = w) }
}

/** `rendered` runs where the DOM would update: after the composable has measured. */
function harness(el: unknown, source: () => unknown, rendered: () => void = () => {}) {
  return mount(
    defineComponent({
      setup() {
        useAnimatedWidth(ref(el as HTMLElement), source)
        watch(source, rendered, { flush: 'post' })
        return () => h('div')
      },
    }),
  )
}

describe('useAnimatedWidth', () => {
  afterEach(() => vi.useRealTimers())

  it('animates from the old width to the new one, then lets go', async () => {
    vi.useFakeTimers()
    const { el, setNatural } = fakeElement(200)
    const name = ref('Short')
    harness(
      el,
      () => name.value,
      () => setNatural(320), // what the new content measures once rendered
    )

    name.value = 'A much longer task name'
    await nextTick()
    await nextTick()

    expect(el.style.transition).toMatch(/width/)
    expect(el.style.width).toBe('320px')

    vi.runAllTimers()
    expect(el.style.width).toBe('')
    expect(el.style.transition).toBe('')
  })

  it('does nothing when the width stays the same', async () => {
    const { el } = fakeElement(200)
    const name = ref('Alpha')
    harness(el, () => name.value)

    name.value = 'Gamma'
    await nextTick()
    await nextTick()

    expect(el.style.width).toBe('')
    expect(el.style.transition).toBe('')
  })
})
