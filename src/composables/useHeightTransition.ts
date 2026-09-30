import { nextTick, onScopeDispose, watch, type Ref } from 'vue'

/** Long enough to read as a reveal, short enough to never feel in the way. */
const DURATION_MS = 220

/**
 * Animate an element between its old and its new natural height whenever
 * `source` changes. CSS cannot transition a content-driven `auto` height, so
 * FLIP it: the watcher runs before the DOM flush (old height), `nextTick` sees
 * the new layout (new height), and old→new is then animated explicitly.
 *
 * The element is clipped while animating, so content that no longer fits the
 * shrinking box is cut off instead of spilling out.
 */
export function useHeightTransition(el: Ref<HTMLElement | null>, source: () => unknown) {
  let clearTimer: number | undefined

  watch(source, () => {
    const node = el.value
    if (!node) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const startH = node.offsetHeight // pre-update (watcher runs before DOM flush)
    void nextTick(() => {
      node.style.transition = 'none'
      node.style.height = '' // back to auto to read the new natural height
      const endH = node.offsetHeight
      if (endH === startH) {
        node.style.transition = ''
        return
      }
      node.style.overflow = 'hidden'
      node.style.height = `${startH}px`
      void node.offsetHeight // reflow so the start height sticks before transitioning
      node.style.transition = `height ${DURATION_MS}ms ease`
      node.style.height = `${endH}px`
      window.clearTimeout(clearTimer)
      clearTimer = window.setTimeout(() => {
        node.style.transition = ''
        node.style.overflow = ''
        node.style.height = '' // release back to auto once settled
      }, DURATION_MS + 40)
    })
  })

  onScopeDispose(() => window.clearTimeout(clearTimer))
}
