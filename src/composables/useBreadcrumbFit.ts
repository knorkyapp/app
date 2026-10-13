import { nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import type { Crumb } from '@/stores/breadcrumbs'

/** A trail as drawn: the crumbs before the "…", those it hides, those after it. */
export interface DrawnTrail {
  before: Crumb[]
  hidden: Crumb[]
  after: Crumb[]
}

/**
 * The trail at a collapse level, the way Carbon and Atlassian collapse theirs:
 * 0 shows every crumb; 1 keeps the first and the last two, the rest behind a
 * "…"; 2 keeps only the last. A level that would hide nothing is skipped by
 * `levelsOf`, so every level shown is shorter than the one before.
 */
export function trailAt(items: Crumb[], level: number): DrawnTrail {
  const n = items.length
  if (level >= 2 && n >= 2)
    return { before: [], hidden: items.slice(0, -1), after: items.slice(-1) }
  if (level >= 1 && n >= 4)
    return { before: items.slice(0, 1), hidden: items.slice(1, -2), after: items.slice(-2) }
  return { before: items, hidden: [], after: [] }
}

/**
 * A phone's trail: without the crumbs its title bar already names (the client
 * or project in the switcher), but never without the page itself.
 */
export function withoutTitleBar(items: Crumb[]): Crumb[] {
  return items.filter((crumb, i) => !crumb.inTitleBar || i === items.length - 1)
}

/** The collapse levels a trail of `n` crumbs has, in order. */
export function levelsOf(n: number): number[] {
  return [0, ...(n >= 4 ? [1] : []), ...(n >= 2 ? [2] : [])]
}

/** Whether the trail needs more room than it has, or its own end is cut short. */
function tooLong(nav: HTMLElement): boolean {
  if (nav.scrollWidth > nav.clientWidth) return true
  const current = nav.querySelector<HTMLElement>('.current')
  return !!current && current.scrollWidth > current.clientWidth
}

/**
 * Collapses the trail in `nav` only as far as it must to fit: tried in full
 * first, then one level shorter at a time, until it fits or none is left (the
 * page's own title is then cut short with an ellipsis). Tried again whenever
 * the trail or the room for it changes.
 */
export function useBreadcrumbFit(nav: Ref<HTMLElement | null>, items: () => Crumb[]) {
  const level = ref(0)
  let observer: ResizeObserver | null = null
  let lastWidth = -1
  let run = 0

  async function fit() {
    const mine = ++run // a newer fit (the trail or the room changed) wins
    for (const next of levelsOf(items().length)) {
      level.value = next
      await nextTick()
      if (mine !== run || !nav.value || !tooLong(nav.value)) return
    }
  }

  watch(items, () => void fit(), { deep: true })
  onMounted(() => {
    void fit()
    if (typeof ResizeObserver !== 'function' || !nav.value) return
    // the bar's width, not the trail's: the trail's own width changes as it
    // collapses, and refitting on that would loop
    const bar = nav.value.closest<HTMLElement>('.statusbar') ?? nav.value
    observer = new ResizeObserver(() => {
      if (bar.clientWidth === lastWidth) return
      lastWidth = bar.clientWidth
      void fit()
    })
    observer.observe(bar)
  })
  onBeforeUnmount(() => observer?.disconnect())

  return { level }
}
