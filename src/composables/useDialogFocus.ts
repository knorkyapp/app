// Where the focus goes as a dialog opens and closes. Reka's own handling
// remembers what was focused when the dialog's content mounted — by then a
// field inside may already have taken the focus — so the opener is noted here,
// in the dialog's setup, before anything inside it exists.

/** Anything that takes the focus: an element, or a component exposing focus(). */
export interface Focusable {
  focus: (options?: FocusOptions) => void
}

export type InitialFocus = () => Focusable | null | undefined

function focusedElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) return null
  return menuTrigger(active) ?? active
}

/** A dialog opened from a menu item or from a row of a popup: the item goes
 *  with its menu or popup, so the focus goes back to the button that opened
 *  that. Reka names a menu's list and a popup by their trigger
 *  (aria-labelledby). A dialog is named by its title instead, so a dialog's
 *  `aria-labelledby` counts only when it points at a popup's button. */
function menuTrigger(el: HTMLElement): HTMLElement | null {
  const menu = el.closest('[role="menu"]')
  const menuTriggerId = menu?.getAttribute('aria-labelledby')
  if (menuTriggerId) return document.getElementById(menuTriggerId)
  const popupTriggerId = el.closest('[role="dialog"]')?.getAttribute('aria-labelledby')
  const trigger = popupTriggerId ? document.getElementById(popupTriggerId) : null
  return trigger?.getAttribute('aria-haspopup') === 'dialog' ? trigger : null
}

/** Where the focus goes when the opener has gone: the task list's Tab stop
 *  (useTaskListKeys), else the main area (focusable, tabindex -1). */
function fallbackTarget(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('#main li[data-task-card][tabindex="0"]') ??
    document.getElementById('main')
  )
}

/** The focus is nowhere, or still inside the dialog that is closing. */
function focusLost(event: Event): boolean {
  const active = document.activeElement
  if (!active || active === document.body || !active.isConnected) return true
  return event.target instanceof Node && event.target.contains(active)
}

/** Handlers for Reka's open-auto-focus and close-auto-focus events.
 *  `initialFocus` names what takes the focus on opening; without it, or when
 *  it returns nothing, Reka focuses the first thing Tab would reach. */
export function useDialogFocus(initialFocus: () => InitialFocus | undefined) {
  let opener = focusedElement()

  /** For a dialog that stays mounted while shut (AppSheet's `open`): notes the
   *  opener again as it opens, before anything inside takes the focus. */
  function noteOpener() {
    opener = focusedElement()
  }

  function onOpenAutoFocus(event: Event) {
    const target = initialFocus()?.()
    if (!target) return
    event.preventDefault()
    target.focus()
  }

  // Back to where the user was. An opener that has gone meanwhile (a task card
  // deleted from its drawer) hands the focus to the task list's stop, else the
  // main area, if the focus was lost with the dialog; focus that has already
  // landed somewhere else stays there.
  function onCloseAutoFocus(event: Event) {
    event.preventDefault()
    if (opener?.isConnected) opener.focus()
    else if (focusLost(event)) fallbackTarget()?.focus()
  }

  return { onOpenAutoFocus, onCloseAutoFocus, noteOpener }
}
