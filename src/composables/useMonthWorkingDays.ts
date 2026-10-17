import { computed } from 'vue'
import { monthKeyOf } from '@/utils/workGoal'
import { useViewStore } from '@/stores/view'

/**
 * A month's working days, as the user picked them in the month plan: Monday
 * to Friday until a day is tapped. `month` is any date in it; this month by
 * default, so a new month starts from Monday to Friday again.
 */
export function useMonthWorkingDays(month: () => Date = () => new Date()) {
  const viewState = useViewStore()
  return computed(() => viewState.workingDaysOf(monthKeyOf(month())))
}
