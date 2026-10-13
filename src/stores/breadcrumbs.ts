import { defineStore } from 'pinia'
import { ref } from 'vue'

export interface Crumb {
  label: string
  to?: string // omit for the current (last) crumb
  /** Named by the phone's title bar too (the client or project in its
   *  switcher, and "Clients" before it), so a phone's trail leaves it out. */
  inTitleBar?: boolean
}

/** The trail for whatever page is on screen, rendered by the status bar.
 *
 *  Pages publish here rather than drawing their own trail, so the bar is the one
 *  place that decides where a location is shown. Writes are owned: a page may
 *  only clear a trail it still holds, because router swaps mount the incoming
 *  page before unmounting the outgoing one — an unguarded clear on unmount would
 *  wipe the trail the new page had just published. */
export const useBreadcrumbsStore = defineStore('breadcrumbs', () => {
  const items = ref<Crumb[]>([])
  // which page's trail is on screen; compared by identity, never read for value
  const owner = ref<symbol | null>(null)

  function set(next: Crumb[], by: symbol) {
    items.value = next
    owner.value = by
  }

  function clear(by: symbol) {
    if (owner.value !== by) return
    items.value = []
    owner.value = null
  }

  return { items, owner, set, clear }
})
