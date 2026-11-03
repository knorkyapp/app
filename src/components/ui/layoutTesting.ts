// A screen for popup placement tests. jsdom lays nothing out, so a popup
// placed against its trigger would always land at 0,0; this gives the sizes a
// browser would. Use with `vi.restoreAllMocks()` and `vi.unstubAllGlobals()`
// in `afterEach`, and call the returned undo there too.
import { vi } from 'vitest'

export interface FakeLayout {
  /** the screen's width, px */
  width: number
  /** where the element the popup is placed against starts, px from the left */
  anchorLeft: number
  /** the popup's own width, px */
  popWidth: number
  /** which element the popup is placed against */
  isAnchor: (el: HTMLElement) => boolean
}

/** Lays out a phone of `width` px; returns what puts the page back. */
export function fakeLayout({ width, anchorLeft, popWidth, isAnchor }: FakeLayout): () => void {
  // the popup follows its anchor as the page moves; nothing moves here
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const html = document.documentElement
  Object.defineProperty(html, 'clientWidth', { configurable: true, get: () => width })
  Object.defineProperty(html, 'clientHeight', { configurable: true, get: () => 640 })
  const size = (el: HTMLElement, w: number) =>
    el.hasAttribute('data-reka-popper-content-wrapper') ? w : 0
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return size(this, popWidth)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return size(this, 120)
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return isAnchor(this)
      ? DOMRect.fromRect({ x: anchorLeft, y: 10, width: 30, height: 30 })
      : DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 })
  })
  return () => {
    // back to the prototype's
    delete (html as { clientWidth?: number }).clientWidth
    delete (html as { clientHeight?: number }).clientHeight
  }
}

/** Where a placed popup's left edge ended up: Reka moves its wrapper. */
export function popupLeft(popup: Element): number {
  const wrapper = popup.parentElement as HTMLElement
  const m = /translate\((-?[\d.]+)px/.exec(wrapper.style.transform)
  return m ? Number(m[1]) : NaN
}
