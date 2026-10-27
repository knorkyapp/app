import { getCurrentInstance, onBeforeUnmount } from 'vue'

/** How long a finger stays down before a press counts as a long press. */
export const LONG_PRESS_MS = 500
/** How far a finger may drift and still be holding still, not swiping. */
const SLOP_PX = 10

/**
 * A tap and a long press on the same control. A finger held still for
 * `LONG_PRESS_MS`, or a right-click (and the context-menu key), is a long
 * press, and the click the browser sends after it is no tap. A finger that
 * moves is a swipe, neither. Bind the returned handlers to the element.
 */
export function useLongPress(onLongPress: () => void, onTap: () => void) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let start: { x: number; y: number } | null = null
  // a long press happened since the last pointerdown: the next click is its
  let pressed = false
  // the held finger's timer opened it: the browser's menu for that same
  // finger is not a second long press
  let held = false

  function cancel() {
    if (timer !== null) clearTimeout(timer)
    timer = null
    start = null
  }

  function longPress() {
    cancel()
    pressed = true
    onLongPress()
  }

  function onPointerdown(e: PointerEvent) {
    pressed = false
    held = false
    cancel()
    if (e.button !== 0) return // a right-click arrives as `contextmenu`
    start = { x: e.clientX, y: e.clientY }
    timer = setTimeout(() => {
      held = true
      longPress()
    }, LONG_PRESS_MS)
  }

  function onPointermove(e: PointerEvent) {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLOP_PX) cancel()
  }

  function onContextmenu(e: Event) {
    e.preventDefault()
    if (held) {
      held = false
      return
    }
    longPress()
  }

  function onClick() {
    if (pressed) {
      pressed = false
      return
    }
    onTap()
  }

  if (getCurrentInstance()) onBeforeUnmount(cancel)

  return {
    onPointerdown,
    onPointermove,
    onPointerup: cancel,
    onPointercancel: cancel,
    onPointerleave: cancel,
    onContextmenu,
    onClick,
  }
}
