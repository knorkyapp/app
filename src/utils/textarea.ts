/** The two things every click-to-edit textarea in the app needs. */

/**
 * Enter on a title editor: plain Enter commits, Shift+Enter breaks the line.
 * Returns true when the key was the commit — the caller then prevents the
 * default and saves. A Shift+Enter is left alone so the textarea inserts the
 * newline itself. Composition (IME) Enter is neither.
 */
export function isCommitEnter(e: KeyboardEvent): boolean {
  // case-insensitive like Vue's own `.enter` modifier — browsers send "Enter",
  // test-utils' `keydown.enter` sends "enter"
  return e.key.toLowerCase() === 'enter' && !e.shiftKey && !e.isComposing
}

/** The first line of a title, for a row that has room for one. */
export function firstLine(text: string): string {
  const nl = text.indexOf('\n')
  return nl === -1 ? text : text.slice(0, nl)
}

/** Size a textarea to its content, so an editor never grows a scrollbar. */
export function autoGrow(el: HTMLTextAreaElement): void {
  el.style.height = 'auto'
  // border-box: scrollHeight excludes the border, so add it back (offsetHeight - clientHeight)
  const borderY = el.offsetHeight - el.clientHeight
  el.style.height = `${el.scrollHeight + borderY}px`
}

/**
 * `v-focus-end`: take the caret on mount and put it after the existing text.
 * Click-to-edit swaps a rendered value for an editor, and landing at the end is
 * what continues the sentence you clicked on rather than overwriting it.
 */
export const vFocusEnd = {
  mounted: (el: HTMLTextAreaElement) => {
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
    autoGrow(el)
  },
}
