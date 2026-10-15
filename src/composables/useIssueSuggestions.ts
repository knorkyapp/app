import { ref, type Ref } from 'vue'
import {
  IssueApiError,
  type ExternalIssue,
  type IssueProvider,
  type IssueSource,
  type SuggestOptions,
} from '@/integrations/issues/types'

export interface SuggestFilters extends SuggestOptions {
  /** Applied locally, not by the provider — it alone knows the tracked tasks. */
  hideTracked: boolean
}

export const DEFAULT_FILTERS: SuggestFilters = {
  assignedToMe: true,
  openOnly: true,
  hideTracked: true,
}

/**
 * The Issues panel's default list, shown before anything is typed. Fetched on
 * mount and on every filter or source change — not on every keystroke; it
 * changes on the provider's timescale, not the user's.
 */
export function useIssueSuggestions(
  providers: Record<IssueSource, IssueProvider>,
  source: Ref<IssueSource>,
  filters: Ref<SuggestFilters>,
) {
  const suggestions = ref<ExternalIssue[]>([])
  const suggestLoading = ref(false)
  const suggestError = ref<IssueApiError | null>(null)
  // Which source the list in `suggestions` came from, so a switch back to a
  // source already fetched does not re-ask, and a switch away never renders one
  // provider's issues under the other's name.
  let suggestedFor: IssueSource | null = null

  // Toggling twice in quick succession must not leave the slower first response
  // overwriting the second — the same guard useIssueSearch uses for typing.
  let inFlight: AbortController | null = null

  async function loadSuggestions(): Promise<void> {
    inFlight?.abort()
    const controller = new AbortController()
    inFlight = controller
    // Captured, not read again after the await: the user may switch source while
    // this is in flight, and the answer belongs to the source that asked.
    const forSource = source.value
    suggestLoading.value = true
    suggestError.value = null
    try {
      const { assignedToMe, openOnly } = filters.value
      const found = await providers[forSource].suggest(
        { assignedToMe, openOnly },
        controller.signal,
      )
      if (!controller.signal.aborted) {
        suggestions.value = found
        suggestedFor = forSource
      }
    } catch (err) {
      // a superseded request's rejection is not this request's failure
      if (controller.signal.aborted || inFlight !== controller) return
      suggestError.value =
        err instanceof IssueApiError ? err : new IssueApiError('api', (err as Error).message)
    } finally {
      if (inFlight === controller) suggestLoading.value = false
    }
  }

  /** Fetch only if what is on screen isn't already this source's list. */
  function ensureSuggestions(usable: boolean): void {
    if (usable && suggestedFor !== source.value) void loadSuggestions()
  }

  /** Drop the list: it belongs to another source, or another configuration. */
  function forget(): void {
    suggestions.value = []
    suggestError.value = null
    suggestedFor = null
  }

  return { suggestions, suggestLoading, suggestError, loadSuggestions, ensureSuggestions, forget }
}
