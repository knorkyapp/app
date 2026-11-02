// Keyboard for dialog tests. jsdom moves no focus on Tab and has no Escape of
// its own, so these send the keydown the dialog listens for; the dialog's own
// handling does the rest.
import { flushPromises, mount } from '@vue/test-utils'

export function pressTab(el: Element, { shift = false } = {}) {
  el.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true }),
  )
}

export function pressEscape(el: Element) {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

/** Lets a dialog finish opening or closing: its focus moves after a tick and a timer. */
export async function settle() {
  await flushPromises()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await flushPromises()
}

/** `mount`, attached to the page. A dialog finds its title by id in the
 *  document, so one mounted off the page has none (and Reka warns). Use with
 *  `enableAutoUnmount(afterEach)`, so no dialog outlives its test. */
export const mountAttached = ((component: Parameters<typeof mount>[0], options = {}) =>
  mount(component, { attachTo: document.body, ...options })) as typeof mount
