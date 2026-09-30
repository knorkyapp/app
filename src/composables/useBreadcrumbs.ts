import { onUnmounted, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { useBreadcrumbsStore, type Crumb } from '@/stores/breadcrumbs'

/** Publish this page's breadcrumb trail to the status bar.
 *
 *  Takes a ref, computed or getter, so a trail built from data that arrives late
 *  (a client name, a task title) updates the bar as it resolves. Call once from
 *  a page's setup; the trail is dropped when that page goes away. */
export function useBreadcrumbs(source: MaybeRefOrGetter<Crumb[]>): void {
  const crumbs = useBreadcrumbsStore()
  // identifies this caller for the lifetime of the component instance, so the
  // store can tell "my page left" from "another page has taken over"
  const owner = Symbol('breadcrumbs')

  watch(
    () => toValue(source),
    (items) => crumbs.set(items, owner),
    { immediate: true },
  )
  onUnmounted(() => crumbs.clear(owner))
}
