import { nextTick, watch, type Ref } from 'vue'

const DURATION_MS = 220

/**
 * Animates an element that is as wide as its content whenever `source`
 * changes it: CSS cannot transition to an intrinsic width in every browser,
 * so this measures the width before and after, animates between the two as
 * fixed widths, and then lets go so the element sizes itself again.
 */
export function useAnimatedWidth(el: Ref<HTMLElement | null>, source: () => unknown): void {
  // The default flush runs before the DOM updates, so this still sees the old width.
  watch(source, async () => {
    const node = el.value
    if (!node || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const from = node.getBoundingClientRect().width
    await nextTick()
    const to = node.getBoundingClientRect().width
    if (Math.abs(from - to) < 1) return

    node.style.width = `${from}px`
    node.getBoundingClientRect() // commit the start width before transitioning
    node.style.transition = `width ${DURATION_MS}ms cubic-bezier(0.4, 0, 0.2, 1)`
    node.style.width = `${to}px`

    let released = false
    const release = () => {
      if (released) return
      released = true
      node.style.width = ''
      node.style.transition = ''
    }
    node.addEventListener('transitionend', release, { once: true })
    setTimeout(release, DURATION_MS + 50) // in case transitionend never fires
  })
}
