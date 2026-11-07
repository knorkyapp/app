// Keyboard for dialog tests. jsdom moves no focus on Tab and has no Escape of
// its own, so these send the keydown the dialog listens for; the dialog's own
// handling does the rest.
import { afterEach } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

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
 *  `cleanUpAfterEach()`, so no dialog outlives its test. */
export const mountAttached = ((component: Parameters<typeof mount>[0], options = {}) =>
  mount(component, { attachTo: document.body, ...options })) as typeof mount

/** For a file of dialog tests: after each test, unmounts what it mounted, then
 *  empties the page of what was put there (the openers, a popup's or a
 *  dialog's content at the page's end). A dialog left behind would still
 *  answer Escape and hold the focus. */
export function cleanUpAfterEach() {
  // after-hooks run last-registered first: this one runs once the unmount is done
  afterEach(() => {
    document.body.innerHTML = ''
  })
  enableAutoUnmount(afterEach)
}
