import { describe, it, expect } from 'vitest'
import type { RouteLocationNormalized } from 'vue-router'
import {
  dropOverlayEntry,
  overlayEntryPopped,
  overlayRedirect,
  pushOverlayEntry,
  releaseOverlayEntry,
} from './overlayHistory'

const to = { path: '/dashboard', query: { a: '1' }, hash: '' } as unknown as RouteLocationNormalized

describe('overlay history entries', () => {
  it('lets a navigation through while no drawer is open', () => {
    expect(overlayRedirect(to)).toBe(true)
  })

  it('turns a link followed inside an open drawer into a replace of its entry, once', () => {
    pushOverlayEntry()
    expect(overlayRedirect(to)).toEqual({
      path: '/dashboard',
      query: { a: '1' },
      hash: '',
      replace: true,
    })
    // the redirect's own pass through the guards
    expect(overlayRedirect(to)).toBe(true)
  })

  it('lets a navigation through once the entry is released or dropped', () => {
    const a = pushOverlayEntry()
    releaseOverlayEntry(a)
    expect(overlayRedirect(to)).toBe(true)
    const b = pushOverlayEntry()
    window.history.pushState({}, '') // something else on top, so dropping goes nowhere
    dropOverlayEntry(b)
    expect(overlayRedirect(to)).toBe(true)
  })

  it('reports an entry popped only once it is no longer on top', () => {
    const token = pushOverlayEntry()
    expect(overlayEntryPopped(token)).toBe(false) // still on top: open
    window.history.replaceState({}, '') // stands in for Back landing on the page under it
    expect(overlayEntryPopped(token)).toBe(true)
    expect(overlayEntryPopped(token)).toBe(false) // spent
  })

  it('keeps a drawer open when Back closes something opened above it', () => {
    const drawer = pushOverlayEntry()
    const above = pushOverlayEntry()
    window.history.replaceState({ ...window.history.state, overlay: drawer }, '') // popped `above`
    expect(overlayEntryPopped(above)).toBe(true)
    expect(overlayEntryPopped(drawer)).toBe(false)
  })
})
