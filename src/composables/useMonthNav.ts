import { computed, ref } from 'vue'

/** How many months before this one the month plan reaches back. */
export const MONTHS_BACK = 3

/**
 * Which month the month plan shows: this one, or one of the `MONTHS_BACK`
 * before it. `month` is its 1st. Nothing ahead of this month — those have
 * no hours yet to show.
 */
export function useMonthNav(now: () => Date = () => new Date()) {
  // months before this one; 0 is this month
  const offset = ref(0)

  const month = computed(() => {
    const d = now()
    return new Date(d.getFullYear(), d.getMonth() - offset.value, 1)
  })
  const isCurrent = computed(() => offset.value === 0)
  const canBack = computed(() => offset.value < MONTHS_BACK)
  const canForward = computed(() => offset.value > 0)

  const back = () => {
    if (canBack.value) offset.value++
  }
  const forward = () => {
    if (canForward.value) offset.value--
  }
  const toCurrent = () => {
    offset.value = 0
  }

  return { month, isCurrent, canBack, canForward, back, forward, toCurrent }
}
