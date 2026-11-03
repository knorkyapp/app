// Where a focus came from, for AppTooltip. A focus opens a tooltip only when
// the Tab key brought it. A focus given back by a dialog, sheet or menu as it
// closes — after a click, a tap, Enter or Escape — does not: the browser even
// draws a focus ring for it after Escape, so `:focus-visible` cannot tell.

let lastKey: string | null = null
/** The element a focus is arriving at, until the task that focused it ends. */
let arriving: EventTarget | null = null
let installed = false

/** Starts listening, once for the whole page. */
export function watchFocusOrigin() {
  if (installed || typeof document === 'undefined') return
  installed = true
  // capture: seen before anything inside handles (or stops) the key
  document.addEventListener('keydown', (e) => (lastKey = e.key), true)
  document.addEventListener('pointerdown', () => (lastKey = null), true)
  document.addEventListener(
    'focus',
    (e) => {
      const target = e.target
      arriving = target
      // not a microtask: those run between the listeners of a native event
      setTimeout(() => {
        if (arriving === target) arriving = null
      }, 0)
    },
    true,
  )
}

/** A focus is arriving at `el` right now, and not from the Tab key. */
export function focusArrivesWithoutTab(el: Element | null | undefined): boolean {
  return !!el && arriving === el && lastKey !== 'Tab'
}
