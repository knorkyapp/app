import { computed, ref } from 'vue'

/** How many months before this one the month plan reaches back. */
export const MONTHS_BACK = 3
/** How many months after this one the month plan reaches ahead, to plan
 *  its days off before it starts. */
export const MONTHS_AHEAD = 1

/**
 * Which month the month plan shows: this one, one of the `MONTHS_BACK`
 * before it, or one of the `MONTHS_AHEAD` after it. `month` is its 1st.
 */
export function useMonthNav(now: () => Date = () => new Date()) {
  // months before this one; 0 is this month, below 0 a month still ahead
  const offset = ref(0)

  const month = computed(() => {
    const d = now()
    return new Date(d.getFullYear(), d.getMonth() - offset.value, 1)
  })
  const isCurrent = computed(() => offset.value === 0)
  /** A month gone by: nothing left in it to plan. */
  const isPast = computed(() => offset.value > 0)
  const canBack = computed(() => offset.value < MONTHS_BACK)
  const canForward = computed(() => offset.value > -MONTHS_AHEAD)

  const back = () => {
    if (canBack.value) offset.value++
  }
  const forward = () => {
    if (canForward.value) offset.value--
  }
  const toCurrent = () => {
    offset.value = 0
  }

  return { month, isCurrent, isPast, canBack, canForward, back, forward, toCurrent }
}
