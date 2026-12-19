import { nextTick, ref } from 'vue'
import type { RouteLocationNormalized, Router } from 'vue-router'

/**
 * The note last opened from a card. Its card and the note page's title share
 * one `view-transition-name`, so the browser moves the title from the card
 * to the page's heading, and back.
 */
export const openedNote = ref<string | null>(null)

const NOTE_PAGE = /^\/notes\/[^/]+$/

/**
 * A move to or from a note's page animates, unless a side panel is open (its
 * card stays in view beside the note, and two elements may not share the
 * name), the browser has no View Transitions or the person asked for less
 * motion.
 */
export function animates(to: RouteLocationNormalized, from: RouteLocationNormalized): boolean {
  if (typeof document === 'undefined' || !('startViewTransition' in document)) return false
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false
  if (to.path === from.path || to.query.panel || from.query.panel) return false
  return NOTE_PAGE.test(to.path) || NOTE_PAGE.test(from.path)
}

/**
 * Wraps each such move in `document.startViewTransition`: the browser takes
 * its picture of the old page, the navigation goes on, and the new picture
 * is taken once Vue has drawn the new page.
 */
export function installViewTransitions(router: Router): void {
  let drawn: (() => void) | null = null

  function finish(): void {
    const done = drawn
    drawn = null
    if (done) void nextTick(done)
  }

  router.beforeResolve((to, from) => {
    if (!animates(to, from)) return
    return new Promise<void>((proceed) => {
      document.startViewTransition(
        () =>
          new Promise<void>((done) => {
            drawn = done
            proceed()
          }),
      )
    })
  })
  // also after a refused or failed move: the picture must not wait for ever
  router.afterEach(finish)
  router.onError(finish)
}
