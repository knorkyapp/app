import { ref } from 'vue'

/** How far a finger must travel, in px, for a slow drag to count as a swipe. */
export const SWIPE_DISTANCE = 40
/** A flick this fast (px per ms) counts once it has moved `FLICK_MIN` px. */
const FLICK_SPEED = 0.5
const FLICK_MIN = 16
/** Movement below this is a tap, not the start of a drag. */
const TAP_SLOP = 8
/** How far the element follows the finger before it stops (visual feedback only). */
const MAX_FOLLOW = 24

/**
 * A vertical swipe on an element, by pointer events: `up` or `down`. While
 * the finger moves the right way, `offset` follows it (capped, for a little
 * give); on release, a long enough drag or a quick flick calls `onSwipe`. A
 * press that moved more than a tap swallows the click that follows, so a swipe
 * that starts on a button does not also press it.
 *
 * Bind `handlers` with `v-on` and `onClickCapture` on the same element.
 */
export function useVerticalSwipe(direction: 'up' | 'down', onSwipe: () => void) {
  const offset = ref(0)
  const sign = direction === 'up' ? -1 : 1
  let startY: number | null = null
  let startT = 0
  let moved = false

  function reset() {
    startY = null
    offset.value = 0
  }

  const handlers = {
    pointerdown(e: PointerEvent) {
      startY = e.clientY
      startT = e.timeStamp
      moved = false
    },
    pointermove(e: PointerEvent) {
      if (startY === null) return
      const travel = (e.clientY - startY) * sign // positive: the right way
      if (Math.abs(e.clientY - startY) > TAP_SLOP) moved = true
      offset.value = Math.max(0, Math.min(travel, MAX_FOLLOW)) * sign
    },
    pointerup(e: PointerEvent) {
      if (startY === null) return
      const travel = (e.clientY - startY) * sign
      const speed = travel / Math.max(1, e.timeStamp - startT)
      reset()
      if (travel >= SWIPE_DISTANCE || (travel >= FLICK_MIN && speed >= FLICK_SPEED)) onSwipe()
    },
    pointercancel: reset,
  }

  function onClickCapture(e: MouseEvent) {
    if (!moved) return
    moved = false
    e.stopPropagation()
    e.preventDefault()
  }

  return { offset, handlers, onClickCapture }
}
