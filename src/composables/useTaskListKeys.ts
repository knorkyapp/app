import { onScopeDispose, watch, type Ref } from 'vue'

/**
 * The tasks page's list as one Tab stop (a roving tabindex). Its cards are the
 * shown `li[data-task-card]` inside `root`, in document order, across every
 * project group and done section. One of them has `tabindex="0"`: the last
 * focused, else the first; the rest have `-1`. A MutationObserver keeps that
 * true while the list changes under it (filtered, folded, marked done).
 *
 * The controls inside a card (play, rename, total, done, ...) are Tab stops
 * only in the card that holds the list's stop: Tab from that card walks its
 * own controls, then leaves the list. In every other card they get
 * `tabindex="-1"` (a click still works); the value they had is kept in
 * `data-tab-rest` and put back when their card takes the stop. Done here, in
 * the DOM, rather than in each lane, so a control added later is covered too;
 * the observer also watches `tabindex`, so a control Vue redraws or re-binds
 * is put back in line.
 *
 * On a card itself: ArrowDown / ArrowUp go to the next / previous card (no
 * wrap), Home / End to the first / last. Enter and Space are the card's own
 * (TaskCard). Keys from inside a card's controls — its buttons, the rename
 * field — are left alone.
 */
const CARD = 'li[data-task-card]'

/** What Tab can reach inside a card. */
const INNER_FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]'
/** Holds an inner control's own tabindex ("" for none) while its card is not the stop. */
const REST = 'data-tab-rest'

/** The attributes that can take a card out of sight (see `isShown`), and
 *  `tabindex`, which a redrawn inner control may bring back. */
const WATCHED_ATTRIBUTES = ['class', 'open', 'hidden', 'inert', 'style', 'tabindex']

/** Make `card`'s inner controls Tab stops (`stop`) or take them out of Tab. */
function syncInner(card: HTMLElement, stop: boolean): void {
  for (const el of card.querySelectorAll<HTMLElement>(INNER_FOCUSABLE)) {
    const own = el.getAttribute('tabindex')
    if (stop) {
      if (!el.hasAttribute(REST)) continue
      const rest = el.getAttribute(REST)
      el.removeAttribute(REST)
      if (rest) el.setAttribute('tabindex', rest)
      else el.removeAttribute('tabindex')
    } else if (own !== '-1') {
      // not yet resting, or its component gave it a new tabindex since
      el.setAttribute(REST, own ?? '')
      el.setAttribute('tabindex', '-1')
    }
  }
}

export function useTaskListKeys(root: Ref<HTMLElement | null>): void {
  let stop: (() => void) | null = null
  watch(
    root,
    (el) => {
      stop?.()
      stop = el ? attach(el) : null
    },
    { immediate: true, flush: 'post' },
  )
  onScopeDispose(() => stop?.())
}

/**
 * Whether a card can be seen and reached. Decided from the markup alone, so it
 * works without layout (jsdom has none): a card folding shut after "done", one
 * in a closed `<details>`, or one under a `hidden`, `inert` or `display: none`
 * (v-show) element is not shown. Cards the list leaves out (a filter, a folded
 * group head) are not rendered at all.
 */
function isShown(card: HTMLElement, root: HTMLElement): boolean {
  if (card.classList.contains('folding')) return false
  if (card.closest('[hidden], [inert]')) return false
  const details = card.closest('details')
  if (details && !details.open && root.contains(details)) return false
  for (let el: HTMLElement | null = card; el && el !== root; el = el.parentElement) {
    if (el.style.display === 'none') return false
  }
  return true
}

function attach(root: HTMLElement): () => void {
  /** The card that holds the Tab stop; the last focused one. */
  let current: HTMLElement | null = null
  /** The shown cards as of the last sync, to find a gone card's neighbour. */
  let order: HTMLElement[] = []
  /** The focus was on a card or inside one, and has not left the list since. */
  let focusInList = false

  const allCards = () => [...root.querySelectorAll<HTMLElement>(CARD)]
  const shownCards = () => allCards().filter((card) => isShown(card, root))

  /** The card nearest to where `gone` was: the next one still shown, else the one before. */
  function neighbour(gone: HTMLElement, shown: HTMLElement[]): HTMLElement | null {
    const at = order.indexOf(gone)
    if (at >= 0) {
      const after = order.slice(at + 1).find((card) => shown.includes(card))
      if (after) return after
      const before = order
        .slice(0, at)
        .reverse()
        .find((card) => shown.includes(card))
      if (before) return before
    }
    return shown[0] ?? null
  }

  /** The focus went with a card that left: to the body, or is still inside it. */
  function focusWentWith(gone: HTMLElement): boolean {
    const active = document.activeElement
    return !active || active === document.body || !active.isConnected || gone.contains(active)
  }

  function sync() {
    const shown = shownCards()
    const gone = current && !shown.includes(current) ? current : null
    if (gone || !current) current = gone ? neighbour(gone, shown) : (shown[0] ?? null)
    order = shown
    for (const card of allCards()) {
      const tabindex = card === current ? '0' : '-1'
      if (card.getAttribute('tabindex') !== tabindex) card.setAttribute('tabindex', tabindex)
      syncInner(card, card === current)
    }
    // the focus went with the card: hand it to the neighbour that took the stop
    if (gone && current && focusInList && focusWentWith(gone)) current.focus()
  }

  function onFocusIn(e: FocusEvent) {
    const card = (e.target as HTMLElement).closest<HTMLElement>(CARD)
    focusInList = card !== null && root.contains(card)
    if (!card || card === current) return
    current = card
    sync()
  }

  function onFocusOut(e: FocusEvent) {
    // null: the window lost the focus, or the focused element was removed
    const to = e.relatedTarget as Node | null
    if (to && !root.contains(to)) focusInList = false
  }

  function onKeydown(e: KeyboardEvent) {
    const card = e.target as HTMLElement
    if (!card.matches?.(CARD) || e.altKey || e.ctrlKey || e.metaKey) return
    const shown = shownCards()
    const at = shown.indexOf(card)
    if (at < 0) return
    const target = moveTarget(e.key, at, shown)
    if (target === undefined) return
    e.preventDefault()
    target?.focus()
  }

  const observer = new MutationObserver(sync)
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: WATCHED_ATTRIBUTES,
  })
  root.addEventListener('focusin', onFocusIn)
  root.addEventListener('focusout', onFocusOut)
  root.addEventListener('keydown', onKeydown)
  sync()

  return () => {
    observer.disconnect()
    root.removeEventListener('focusin', onFocusIn)
    root.removeEventListener('focusout', onFocusOut)
    root.removeEventListener('keydown', onKeydown)
  }
}

/** Where a key moves from card `at`: a card, null (an edge: stay), or undefined (not ours). */
function moveTarget(key: string, at: number, shown: HTMLElement[]): HTMLElement | null | undefined {
  switch (key) {
    case 'ArrowDown':
      return shown[at + 1] ?? null
    case 'ArrowUp':
      return shown[at - 1] ?? null
    case 'Home':
      return shown[0]
    case 'End':
      return shown[shown.length - 1]
    default:
      return undefined
  }
}
