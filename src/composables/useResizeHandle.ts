import { ref } from 'vue'

/** How far one arrow-key press moves a resizable edge. */
export const RESIZE_KEY_STEP = 16

export interface ResizeHandleOptions {
  /** The committed width the drag starts from. */
  width: () => number
  /** Keeps a wanted width inside what may be shown. */
  clamp: (next: number) => number
  /** Stores the width once the gesture ends (or an arrow key fires). */
  commit: (next: number) => void
  /** +1 when dragging right widens the box, -1 when dragging left does. */
  direction: 1 | -1
}

/**
 * The drag behind a resizable edge — shared by the left sidebar and the right
 * panel so both feel the same. Pointer moves land in `dragWidth` once per
 * frame; release commits the last one directly, so a nudge shorter than a
 * frame still sticks. Arrow keys move the edge by RESIZE_KEY_STEP.
 */
export function useResizeHandle(opts: ResizeHandleOptions) {
  /** live width during a drag; null means "use the committed value" */
  const dragWidth = ref<number | null>(null)
  let frame = 0

  function onPointerDown(event: PointerEvent): void {
    const handle = event.currentTarget as HTMLElement
    // jsdom implements neither capture method, hence the optional calls
    handle.setPointerCapture?.(event.pointerId)
    // Suppresses .app's grid-template-columns transition (App.vue) for the
    // duration of the drag — without this every drag frame animates over 0.16s
    // and the edge trails the pointer instead of tracking it.
    document.body.classList.add('panel-dragging')
    const startX = event.clientX
    const startWidth = opts.width()
    // the width from the most recent pointermove, applied on release even if its
    // queued rAF frame never got a chance to run (see endDrag)
    let pendingWidth: number | null = null

    function onMove(move: PointerEvent): void {
      pendingWidth = opts.clamp(startWidth + opts.direction * (move.clientX - startX))
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (pendingWidth !== null) dragWidth.value = pendingWidth
      })
    }

    function endDrag(): void {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', endDrag)
      handle.removeEventListener('pointercancel', endDrag)
      document.body.classList.remove('panel-dragging')
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      // Apply the last known width directly instead of relying on the queued rAF
      // frame: a gesture short enough to fire one pointermove and release within
      // the same frame would otherwise persist nothing.
      if (pendingWidth !== null) opts.commit(pendingWidth)
      dragWidth.value = null
    }

    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', endDrag)
    // A cancelled gesture (e.g. the OS takes over the pointer) must clean up
    // exactly like a normal release, or the listeners and dragWidth both leak.
    handle.addEventListener('pointercancel', endDrag)
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const towardsRight = event.key === 'ArrowRight' ? 1 : -1
    opts.commit(opts.clamp(opts.width() + opts.direction * towardsRight * RESIZE_KEY_STEP))
  }

  return { dragWidth, onPointerDown, onKeydown }
}
