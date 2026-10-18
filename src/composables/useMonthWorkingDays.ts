import { computed } from 'vue'
import { monthKeyOf } from '@/utils/workGoal'
import { useWorkingDaysStore } from '@/stores/workingDays'

/**
 * A month's working days, as the user picked them in the month plan: Monday
 * to Friday, as the user changed them. `month` is any date in it; this month by
 * default, so a new month starts from Monday to Friday again.
 */
export function useMonthWorkingDays(month: () => Date = () => new Date()) {
  const workingDays = useWorkingDaysStore()
  return computed(() => workingDays.workingDaysOf(monthKeyOf(month())))
}
