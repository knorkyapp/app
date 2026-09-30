import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue'
import { reportStateKey } from './useReportQuery'
import type { EntryQuery, GroupDimension, ReportMode, SavedView } from '@/domain/types'

export interface ReportState {
  query: EntryQuery
  dimensions: GroupDimension[]
  mode: ReportMode
}

/**
 * Which saved view — if any — the report on screen currently *is*.
 *
 * Derived by comparing the URL each candidate would produce rather than by
 * remembering what was last clicked, so it survives a reload, a shared link, or
 * a filter change that happens to land back on a saved view. Both the switcher
 * in the report and the breadcrumb trail read from this, so the two can never
 * disagree about which view you are looking at.
 *
 * `candidates` is passed in rather than read from the store here: the switcher
 * matches only within the workspace it lists, and highlighting a view that
 * isn't in that list would name something the user cannot see.
 */
export function useActiveSavedView(
  state: MaybeRefOrGetter<ReportState>,
  candidates: MaybeRefOrGetter<SavedView[]>,
): ComputedRef<SavedView | null> {
  const currentKey = computed(() => {
    const s = toValue(state)
    return reportStateKey(s.query, s.dimensions, s.mode)
  })
  return computed(
    () =>
      toValue(candidates).find(
        (v) => reportStateKey(v.query, v.groupBy, v.mode) === currentKey.value,
      ) ?? null,
  )
}
