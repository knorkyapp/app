import { computed, type Ref } from 'vue'

/** How many trailing characters to always keep after the ellipsis. */
const TAIL = 7

let sharedCanvas: HTMLCanvasElement | null = null
function makeMeasure(font: string): (s: string) => number {
  try {
    if (!sharedCanvas) sharedCanvas = document.createElement('canvas')
    const ctx = sharedCanvas.getContext('2d')
    if (!ctx) return () => 0
    ctx.font = font
    return (s) => ctx.measureText(s).width
  } catch {
    return () => 0
  }
}

/**
 * Truncate `text` to `max` px using `measure`, keeping as much of the start as
 * fits plus an ellipsis and the last `tail` characters:
 * "Long task name one" -> "Long t…ame one". Returns the full text when it fits.
 */
export function truncateWithTail(
  text: string,
  max: number,
  measure: (s: string) => number,
  tail = TAIL,
): string {
  if (measure(text) <= max) return text
  if (text.length <= tail + 1) return text

  const suffix = '…' + text.slice(-tail)
  // largest number of leading chars such that `<start>…<last tail>` still fits
  let lo = 0
  let hi = text.length - tail
  let best = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (measure(text.slice(0, mid) + suffix) <= max) {
      best = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return text.slice(0, best) + suffix
}

/**
 * Truncate `text` to fit `el`'s CSS `max-width` (start + "…" + last chars).
 * Measuring against the constant max-width (the box never shrinks below it)
 * keeps the result stable regardless of the top bar width. No-ops where
 * measurement isn't available (e.g. jsdom).
 */
export function useMiddleEllipsis(el: Ref<HTMLElement | null>, text: Ref<string>): Ref<string> {
  return computed(() => {
    const t = text.value
    const node = el.value
    if (!t || !node) return t
    const cs = getComputedStyle(node)
    const cap = parseFloat(cs.maxWidth)
    if (!Number.isFinite(cap) || cap <= 0) return t // no cap -> nothing to measure against
    const measure = makeMeasure(`${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`)
    return truncateWithTail(t, cap - 2, measure)
  })
}
