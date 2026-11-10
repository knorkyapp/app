/**
 * Context flags and the tiny `when` language.
 *
 * Deliberately not an expression language: identifiers, `!` and `&&` only. An
 * unknown identifier evaluates false rather than throwing, so a typo disables
 * one binding instead of breaking dispatch.
 */

export interface KeymapContext {
  /** focus is in a text field */
  editing: boolean
  /** a modal dialog is mounted */
  modalOpen: boolean
  /** the one modal open is the command palette (`data-palette`). Read only by
   *  the dispatcher's `inDialogs` rule, so a repeated Ctrl+K is swallowed; not
   *  a `when` flag. */
  paletteOnly?: boolean
}

const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]'

export const CONTEXT_FLAGS: ReadonlySet<string> = new Set(['editing', 'modalOpen'])

export function evaluateWhen(expr: string | undefined, ctx: KeymapContext): boolean {
  const text = expr?.trim()
  if (!text) return true
  return text.split('&&').every((raw) => {
    const term = raw.trim()
    const negated = term.startsWith('!')
    const name = (negated ? term.slice(1) : term).trim()
    if (!CONTEXT_FLAGS.has(name)) return false // unknown flag: never fires
    const value = ctx[name as keyof KeymapContext]
    return negated ? !value : value
  })
}

/** Read the live context from the DOM at dispatch time. */
export function readContext(doc: Document): KeymapContext {
  const el = doc.activeElement as HTMLElement | null
  const tag = el?.tagName
  const editing =
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el?.getAttribute('contenteditable') === 'true' ||
    el?.isContentEditable === true
  const modals = [...doc.querySelectorAll(MODAL_SELECTOR)]
  return {
    editing: Boolean(editing),
    modalOpen: modals.length > 0,
    paletteOnly: modals.length > 0 && modals.every((m) => m.hasAttribute('data-palette')),
  }
}
