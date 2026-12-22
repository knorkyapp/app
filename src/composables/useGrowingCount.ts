import { ref, watch, type Ref } from 'vue'

/**
 * How many items of a long list to draw: a first batch, and one more each
 * time `end`, an element after the last one, comes near the screen. A few
 * hundred cards take longer to draw than to read, and most are never looked at.
 */
export function useGrowingCount(
  end: Ref<HTMLElement | null>,
  total: () => number,
  { first = 60, step = 60 }: { first?: number; step?: number } = {},
) {
  const count = ref(first)
  // a browser without the observer draws the whole list
  if (typeof IntersectionObserver === 'undefined') count.value = Infinity

  watch(
    // anew after every batch: an end still in view is only reported once
    [end, count, total],
    ([el, drawn, all], _old, onCleanup) => {
      if (!el || drawn >= all) return
      const observer = new IntersectionObserver(
        (seen) => {
          if (seen.some((s) => s.isIntersecting)) count.value += step
        },
        { rootMargin: '800px' },
      )
      observer.observe(el)
      onCleanup(() => observer.disconnect())
    },
    { flush: 'post', immediate: true },
  )

  return count
}
