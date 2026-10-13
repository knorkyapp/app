import { ref, watch } from 'vue'
import { getRepository } from '@/storage'
import { useReportQuery } from '@/composables/useReportQuery'
import { useSyncStore } from '@/stores/sync'
import { breakMsInRange } from '@/utils/report/breakTime'
import { clockNow } from '@/utils/clock'

/**
 * Break time in the report's date range. Breaks belong to no workspace,
 * client or project, so only the range applies — the other filters do not.
 */
export function useBreakTotal() {
  const { state } = useReportQuery()
  const sync = useSyncStore()
  const ms = ref(0)
  let seq = 0

  async function reload(): Promise<void> {
    const mine = ++seq
    const { from, to } = state.value.query
    try {
      const repo = await getRepository()
      const breaks = await repo.listBreaks(from, to)
      if (mine === seq) ms.value = breakMsInRange(breaks, from, to, clockNow())
    } catch {
      if (mine === seq) ms.value = 0 // the work totals still show; breaks are extra
    }
  }

  watch([() => state.value.query.from, () => state.value.query.to], reload, { immediate: true })
  watch(() => sync.revision, reload)
  return { ms }
}
