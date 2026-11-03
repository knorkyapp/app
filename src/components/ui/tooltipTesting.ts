// Keyboard focus for tooltip tests. AppTooltip opens on a focus only when the
// Tab key brought it (focusOrigin.ts); jsdom moves no focus on Tab, so this
// presses the key and then moves the focus, as the browser would.

/** Moves the focus to `el` the way Tab does. */
export function tabTo(el: HTMLElement) {
  const from = document.activeElement ?? document.body
  from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
  el.focus()
}
