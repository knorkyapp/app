import { ref, toValue, type MaybeRefOrGetter, type Ref } from 'vue'
import { IssueApiError, type ExternalIssue, type IssueProvider } from './types'

export const SEARCH_DEBOUNCE_MS = 300

export interface IssueSearch {
  results: Ref<ExternalIssue[]>
  loading: Ref<boolean>
  /** True from the moment a non-empty query is queued until its debounce fires
   *  (or is superseded/cleared) — lets the caller tell "nothing sent yet" apart
   *  from "sent and came back empty", which `loading` alone cannot. */
  pending: Ref<boolean>
  error: Ref<IssueApiError | null>
  search(term: string): void
}

/** `provider` may be a getter so the caller can switch sources without
 *  rebuilding the search state — every request reads whichever provider is
 *  active at the moment it is sent. */
export function useIssueSearch(provider: MaybeRefOrGetter<IssueProvider>): IssueSearch {
  const results = ref<ExternalIssue[]>([])
  const loading = ref(false)
  const pending = ref(false)
  const error = ref<IssueApiError | null>(null)

  let timer: ReturnType<typeof setTimeout> | null = null
  let inFlight: AbortController | null = null

  function search(term: string): void {
    if (timer) clearTimeout(timer)
    const trimmed = term.trim()
    if (!trimmed) {
      inFlight?.abort()
      results.value = []
      error.value = null
      loading.value = false
      pending.value = false
      return
    }
    pending.value = true
    timer = setTimeout(() => void run(trimmed), SEARCH_DEBOUNCE_MS)
  }

  async function run(term: string): Promise<void> {
    inFlight?.abort() // a superseded search is not a failure — its rejection is swallowed below
    const controller = new AbortController()
    inFlight = controller
    pending.value = false
    loading.value = true
    error.value = null
    try {
      const found = await toValue(provider).search(term, controller.signal)
      if (!controller.signal.aborted) results.value = found
    } catch (err) {
      // `controller` is owned right here, so `signal.aborted` is true whenever
      // *this* request was cancelled — regardless of what shape the rejection
      // took (a DOMException, a bare Error from the real transport, or a raw
      // Rust error string). Checking the error's type instead would miss the
      // case where the user clears the box: search('') aborts `inFlight`
      // without starting a new run, so the stale-rejection guard below (which
      // only catches a *superseded* request) never fires for it.
      if (controller.signal.aborted) return
      // Belt-and-braces against a stale rejection: even if a superseded request
      // rejects with something other than an abort, it must not overwrite the
      // error state of a newer request that may have already succeeded.
      if (inFlight !== controller) return
      error.value =
        err instanceof IssueApiError ? err : new IssueApiError('api', (err as Error).message)
      // results are deliberately NOT cleared, so a failed refresh doesn't wipe what's already on screen
    } finally {
      if (inFlight === controller) loading.value = false
    }
  }

  return { results, loading, pending, error, search }
}
