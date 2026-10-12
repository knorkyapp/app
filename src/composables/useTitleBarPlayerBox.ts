import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

/** Space kept between the player and the controls either side of it. */
const CLEARANCE = 16

export interface PlayerBoxInput {
  /** Left and right edges of the page's content box (inside its padding). */
  contentLeft: number
  contentRight: number
  /** Width of the title bar. */
  barWidth: number
  /** Where the title bar's left controls (burger, logo) end. */
  leftEnd: number
  /** Where its right controls (today's total, search, …) begin. */
  rightStart: number
}

/** The page's own width cap (.page in tokens.css). */
const PAGE_MAX = 880

/**
 * Below this box width today's total drops its words ("Work today") and shows
 * the time alone: the running task (200px at its narrowest) and the labelled
 * total no longer sit side by side with room to spare.
 */
export const COMPACT_BELOW = 480
/**
 * Below this the running task leaves the bar for the floating player: even at
 * its narrowest, beside the bare time, it would run under the controls on the
 * right — on the desktop app, the window's own buttons.
 */
export const FLOAT_BELOW = 290

export type TopBarFit = 'full' | 'compact' | 'float'

/** How the running task and today's total fit a middle box `width` wide. */
export function topBarFit(width: number): TopBarFit {
  if (width < FLOAT_BELOW) return 'float'
  if (width < COMPACT_BELOW) return 'compact'
  return 'full'
}

/**
 * The title bar's middle box, as left and right insets: the page's own box
 * (its content column, capped at the page width and centred, as .page is), so
 * what sits at its edges lines up with the page's edges below. Narrowed where
 * it would reach under the controls at either end of the bar.
 */
export function playerBox(i: PlayerBoxInput): { left: number; right: number } {
  const column = i.contentRight - i.contentLeft
  const width = Math.min(PAGE_MAX, column)
  const pageLeft = i.contentLeft + (column - width) / 2
  const pageRight = pageLeft + width
  return {
    left: Math.max(pageLeft, i.leftEnd + CLEARANCE),
    right: i.barWidth - Math.min(pageRight, i.rightStart - CLEARANCE),
  }
}

function contentBox(el: HTMLElement): { left: number; right: number } {
  const rect = el.getBoundingClientRect()
  const style = getComputedStyle(el)
  const left = rect.left + el.clientLeft + parseFloat(style.paddingLeft)
  // clientWidth leaves out the scrollbar gutter, which the page never uses
  const right = rect.left + el.clientLeft + el.clientWidth - parseFloat(style.paddingRight)
  return { left, right }
}

/**
 * Keeps `left` / `right` (px insets for the title bar's middle box) in step
 * with the page. The title bar spans the whole window while the page sits in
 * the content well — after the sidebar, inside its margin and padding, and
 * before the side panel and the rail — so the box is measured from the page
 * itself rather than worked out from the sidebar's width.
 */
export function useTitleBarPlayerBox(
  bar: Ref<HTMLElement | null>,
  leftControls: Ref<HTMLElement | null>,
  rightControls: Ref<HTMLElement | null>,
) {
  const left = ref(0)
  const right = ref(0)
  const width = ref(PAGE_MAX)
  let observer: ResizeObserver | null = null

  function measure() {
    const page = document.querySelector<HTMLElement>('.page-scroll')
    if (!bar.value || !page) return
    const barRect = bar.value.getBoundingClientRect()
    const content = contentBox(page)
    const box = playerBox({
      contentLeft: content.left - barRect.left,
      contentRight: content.right - barRect.left,
      barWidth: barRect.width,
      leftEnd: (leftControls.value?.getBoundingClientRect().right ?? barRect.left) - barRect.left,
      rightStart:
        (rightControls.value?.getBoundingClientRect().left ?? barRect.right) - barRect.left,
    })
    left.value = Math.round(box.left)
    right.value = Math.round(box.right)
    width.value = Math.round(barRect.width - box.left - box.right)
  }

  onMounted(() => {
    measure()
    if (typeof ResizeObserver !== 'function') return
    observer = new ResizeObserver(measure)
    for (const el of [
      bar.value,
      leftControls.value,
      rightControls.value,
      document.querySelector('.page-scroll'),
    ]) {
      if (el) observer.observe(el)
    }
  })
  onBeforeUnmount(() => observer?.disconnect())

  return { left, right, width }
}
