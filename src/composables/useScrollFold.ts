import { ref, type Ref } from 'vue'
import { useEventListener } from '@vueuse/core'

/** How far a scroll down must travel, in px, before the player folds. */
export const FOLD_DISTANCE = 24
/** A scroll this slow (px per ms) or slower folds in `FOLD_MAX_MS`. */
export const FOLD_MIN_SPEED = 0.3
/** A scroll this fast or faster folds in `FOLD_MIN_MS`. */
export const FOLD_MAX_SPEED = 5
// a phone's flick runs at several px per ms: even the fastest fold stays visible
export const FOLD_MIN_MS = 250
export const FOLD_MAX_MS = 800
/** Unfolding by a tap has no scroll to follow: one steady pace. */
export const UNFOLD_MS = 260
/** A pause this long (ms) between scroll events starts a new scroll. */
const GESTURE_GAP_MS = 150

/**
 * How long the fold takes for a scroll at `speed` px per ms: the faster the
 * scroll, the faster the fold, between `FOLD_MAX_MS` for a slow scroll and
 * `FOLD_MIN_MS` for a flick, and linear in between.
 */
export function foldDuration(speed: number): number {
  const t = (speed - FOLD_MIN_SPEED) / (FOLD_MAX_SPEED - FOLD_MIN_SPEED)
  const clamped = Math.min(1, Math.max(0, t))
  return Math.round(FOLD_MAX_MS - clamped * (FOLD_MAX_MS - FOLD_MIN_MS))
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * Folds the phone's floating player when the page scrolls down, at the pace of
 * the scroll that folded it: any scrolling element counts (the page scrolls
 * in `.page-scroll`, not the window), except those `ignore` says are the
 * player's own. Scrolled back to the top, the element that folded it unfolds
 * it, at that scroll's pace; `unfold()` does it at once.
 */
export function useScrollFold(ignore: (target: Element) => boolean): {
  folded: Ref<boolean>
  durationMs: Ref<number>
  unfold: () => void
} {
  const folded = ref(false)
  const durationMs = ref(UNFOLD_MS)

  // the scroll under way: where and when it started, and where it was last seen
  let target: Element | null = null
  let startTop = 0
  let startTime = 0
  let lastTime = 0
  // the element whose scrolling folded the player: back at its top, it unfolds
  let foldedBy: Element | null = null

  useEventListener(
    document,
    'scroll',
    (e: Event) => {
      const el = e.target
      if (!(el instanceof Element) || ignore(el)) return
      const now = performance.now()
      if (el !== target || now - lastTime > GESTURE_GAP_MS) {
        target = el
        startTop = el.scrollTop
        startTime = now
      }
      lastTime = now
      const distance = Math.abs(el.scrollTop - startTop)
      // the scroll so far sets the pace; a frame is the shortest it can take
      const pace = () =>
        reducedMotion() ? 0 : foldDuration(distance / Math.max(now - startTime, 16))
      if (folded.value) {
        if (el !== foldedBy || el.scrollTop > 0) return
        durationMs.value = pace()
        folded.value = false
        return
      }
      // a scroll up leaves it as it is: it is on its way to the top, which unfolds
      if (el.scrollTop - startTop < FOLD_DISTANCE) return
      durationMs.value = pace()
      foldedBy = el
      folded.value = true
    },
    // scroll does not bubble, so catch it on the way down
    { capture: true, passive: true },
  )

  function unfold() {
    durationMs.value = reducedMotion() ? 0 : UNFOLD_MS
    folded.value = false
  }

  return { folded, durationMs, unfold }
}
