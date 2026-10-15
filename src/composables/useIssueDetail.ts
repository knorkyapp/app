import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  isIssueSource,
  IssueApiError,
  type IssueDetail,
  type IssueProvider,
  type IssueSource,
} from '@/integrations/issues/types'

/** The one issue the Issues panel shows, named by the URL. */
export function useIssueDetail(providers: Record<IssueSource, IssueProvider>) {
  const route = useRoute()
  const router = useRouter()

  // Which issue the panel is showing, straight off the URL — the same place the
  // panel's own visibility lives, so opening one is a normal navigation that
  // back and forward already understand.
  const openIssueId = computed(() => {
    const id = route.query.issue
    return typeof id === 'string' && id !== '' ? id : null
  })

  // An externalId only means something to the provider that issued it, so the
  // source travels with it. Links made before GitHub existed carry no source at
  // all — those are Linear's, which is the only thing they could have been.
  const openIssueSource = computed<IssueSource>(() =>
    isIssueSource(route.query.issueSource) ? route.query.issueSource : 'linear',
  )

  const detail = ref<IssueDetail | null>(null)
  const detailLoading = ref(false)
  const detailError = ref<IssueApiError | null>(null)
  const detailMissing = ref(false)
  let detailInFlight: AbortController | null = null

  async function loadDetail(id: string): Promise<void> {
    detailInFlight?.abort()
    const controller = new AbortController()
    detailInFlight = controller
    detailLoading.value = true
    detailError.value = null
    detailMissing.value = false
    try {
      const found = await providers[openIssueSource.value].get(id, controller.signal)
      if (controller.signal.aborted) return
      detail.value = found
      detailMissing.value = found === null
    } catch (err) {
      if (controller.signal.aborted || detailInFlight !== controller) return
      detailError.value =
        err instanceof IssueApiError ? err : new IssueApiError('api', (err as Error).message)
    } finally {
      if (detailInFlight === controller) detailLoading.value = false
    }
  }

  /** Forget the issue on screen, and any fetch still on its way. */
  function clearDetail(): void {
    detailInFlight?.abort()
    detail.value = null
    detailError.value = null
    detailMissing.value = false
  }

  function closeDetail(): void {
    void router.replace({ query: { ...route.query, issue: undefined } })
  }

  return {
    openIssueId,
    openIssueSource,
    detail,
    detailLoading,
    detailError,
    detailMissing,
    loadDetail,
    clearDetail,
    closeDetail,
  }
}
