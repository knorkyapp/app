import { computed, watch } from 'vue'
import { defaultWorkingDays, monthDays } from '@/utils/workGoal'
import { useViewStore } from '@/stores/view'

/**
 * This month's working days, as the user picked them in the month plan:
 * Monday to Friday until a day is tapped. A new month starts from that again.
 */
export function useMonthWorkingDays(now: () => Date = () => new Date()) {
  const viewState = useViewStore()

  // "YYYY-MM" — the key the working-day selection is scoped to
  const monthKey = computed(() => {
    const d = now()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })

  // A watch rather than a computed: seeding writes to the very store field the
  // plan reads, and a computed that mutates its own dependency invalidates
  // itself. `immediate` makes the selection exist before the first render.
  watch(
    monthKey,
    (key) => viewState.ensureWorkingDays(key, () => defaultWorkingDays(monthDays(now()))),
    { immediate: true },
  )

  return computed(() => viewState.workingDays)
}
