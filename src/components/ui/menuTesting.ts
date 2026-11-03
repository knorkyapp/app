// Keyboard and page lookups for dropdown menu tests. A menu's list is moved
// to the end of the page (DropdownMenuPortal), out of the wrapper's own
// element, so it is looked for in the whole page.
import { DOMWrapper } from '@vue/test-utils'
import { settle } from './dialogTesting'

/** The page, for finding what a menu put at its end. */
export function page() {
  return new DOMWrapper(document.body)
}

/** A key pressed where the focus is (or on `el`). */
export function press(key: string, el: Element | null = document.activeElement) {
  el?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

/** Opens a menu from its trigger with the keyboard, as Enter would, and lets
 *  it finish: the focus then is on its first item. */
export async function openWithKeyboard(trigger: Element) {
  press('Enter', trigger)
  await settle()
}

/** Text of the menu item that has the focus. */
export function focusedText() {
  return document.activeElement?.textContent?.trim() ?? ''
}
