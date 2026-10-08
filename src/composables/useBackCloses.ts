import { onBeforeUnmount, onMounted, watch } from 'vue'
import {
  dropOverlayEntry,
  overlayEntryPopped,
  pushOverlayEntry,
  releaseOverlayEntry,
} from '@/router/overlayHistory'

/**
 * Lets the browser's Back button close a drawer instead of leaving the page
 * under it (see `router/overlayHistory`). `isOpen` says when the drawer is
 * showing; leave it out for one that shows exactly while mounted.
 *
 * `release()` is for leaving by navigation from code: call it, then
 * `router.replace`, so the new page takes the drawer's entry. Links followed
 * inside the drawer need nothing: the router guard does the same for them.
 */
export function useBackCloses(close: () => void, isOpen?: () => boolean): { release: () => void } {
  let token: number | null = null

  function opened() {
    if (token === null) token = pushOverlayEntry()
  }
  function shut() {
    if (token === null) return
    dropOverlayEntry(token)
    token = null
  }
  function onPop() {
    if (token === null || !overlayEntryPopped(token)) return
    token = null
    close()
  }

  onMounted(() => {
    window.addEventListener('popstate', onPop)
    if (!isOpen) opened()
  })
  if (isOpen) watch(isOpen, (open) => (open ? opened() : shut()), { immediate: true })
  onBeforeUnmount(() => {
    window.removeEventListener('popstate', onPop)
    shut()
  })

  return {
    release: () => {
      if (token !== null) releaseOverlayEntry(token)
      token = null
    },
  }
}
