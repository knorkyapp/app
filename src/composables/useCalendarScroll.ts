import { nextTick, watch, type Ref } from 'vue'

/** The hour the calendar shows first in a week or day without work. */
const DEFAULT_HOUR = 8
/** Room left above the first work of the week, so it does not sit on the edge. */
const LEAD_MINUTES = 30

/**
 * The calendar shows the whole day, midnight to midnight; this scrolls the
 * week or day on screen to where its work begins (or to 08:00 when there is
 * none), each time it opens or another week is shown, and once more when the
 * entries arrive after it opened. Not on later reloads: adding time must not
 * move the week under the pointer.
 */
export function useCalendarScroll(
  root: Ref<{ $el?: Element } | null>,
  starts: () => Date[],
  hourPx: number,
) {
  type Range = { view?: string; startDate?: Date; endDate?: Date }
  let shown: Range = {}
  async function scrollToWork(range: Range) {
    shown = range
    if (range.view === 'month' || !range.startDate || !range.endDate) return
    const from = range.startDate.getTime()
    const to = range.endDate.getTime()
    let first = Infinity
    for (const d of starts()) {
      const t = d.getTime()
      if (t >= from && t <= to) first = Math.min(first, d.getHours() * 60 + d.getMinutes())
    }
    if (first === Infinity) first = DEFAULT_HOUR * 60 + LEAD_MINUTES
    await nextTick()
    const body = root.value?.$el?.querySelector?.('.vuecal__bg')
    if (body) body.scrollTop = (Math.max(0, first - LEAD_MINUTES) / 60) * hourPx
  }
  watch(
    () => starts().length > 0,
    (has) => {
      if (has) void scrollToWork(shown)
    },
  )
  return { scrollToWork }
}
