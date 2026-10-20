import { describe, it, expect, vi, afterEach } from 'vitest'

const openUrl = vi.fn()
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: (url: string) => openUrl(url) }))

import {
  isMiddleClick,
  openExternal,
  openExternalFromEvent,
  openExternalWindow,
} from './openExternal'

const URL = 'https://github.com/acme/web/issues/42'

function pretendDesktop(on: boolean): void {
  const w = window as unknown as Record<string, unknown>
  if (on) w.__TAURI_INTERNALS__ = {}
  else delete w.__TAURI_INTERNALS__
}

describe('openExternal', () => {
  afterEach(() => {
    pretendDesktop(false)
    openUrl.mockReset()
    vi.restoreAllMocks()
  })

  it('lets the browser open its own tab on the web', async () => {
    const spy = vi.spyOn(window, 'open').mockReturnValue(null)
    await openExternal(URL)
    // noreferrer implies noopener, so the new tab cannot reach back in here
    expect(spy).toHaveBeenCalledWith(URL, '_blank', 'noreferrer')
    expect(openUrl).not.toHaveBeenCalled()
  })

  // The whole reason this exists: Tauri blocks new windows, so window.open —
  // and a plain target="_blank" — is a dead end in the desktop webview. Only
  // Rust can reach the system browser.
  it('hands the URL to the system browser on the desktop', async () => {
    pretendDesktop(true)
    const spy = vi.spyOn(window, 'open').mockReturnValue(null)

    await openExternal(URL)

    expect(openUrl).toHaveBeenCalledWith(URL)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('openExternalWindow', () => {
  afterEach(() => {
    pretendDesktop(false)
    openUrl.mockReset()
    vi.restoreAllMocks()
  })

  it('opens a window of its own on the web, reused by name', async () => {
    const spy = vi.spyOn(window, 'open').mockReturnValue(null)
    await openExternalWindow(URL, 'profile')
    expect(spy).toHaveBeenCalledWith(URL, 'profile', expect.stringContaining('popup'))
    expect(spy.mock.calls[0][2]).toContain('noreferrer')
    expect(openUrl).not.toHaveBeenCalled()
  })

  it('hands the URL to the system browser on the desktop', async () => {
    pretendDesktop(true)
    const spy = vi.spyOn(window, 'open').mockReturnValue(null)

    await openExternalWindow(URL, 'profile')

    expect(openUrl).toHaveBeenCalledWith(URL)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('openExternalFromEvent', () => {
  afterEach(() => {
    pretendDesktop(false)
    openUrl.mockReset()
  })

  // On the desktop the anchor is a dead end, so the gesture is carried out by
  // hand — and the anchor's own (useless) default has to be called off.
  it('takes the gesture over on the desktop', async () => {
    pretendDesktop(true)
    const event = new MouseEvent('click', { cancelable: true })

    openExternalFromEvent(event, URL)

    expect(event.defaultPrevented).toBe(true)
    // the opener plugin is imported lazily, so the call lands a tick later —
    // awaiting it here also keeps it from leaking into the next test
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith(URL))
  })

  // In a browser the anchor already opens a tab; stepping in would open two.
  it('leaves the anchor to the browser everywhere else', () => {
    const event = new MouseEvent('click', { cancelable: true })

    openExternalFromEvent(event, URL)

    expect(event.defaultPrevented).toBe(false)
    expect(openUrl).not.toHaveBeenCalled()
  })
})

describe('isMiddleClick', () => {
  it('is true for the middle button only', () => {
    expect(isMiddleClick(new MouseEvent('auxclick', { button: 1 }))).toBe(true)
    expect(isMiddleClick(new MouseEvent('auxclick', { button: 2 }))).toBe(false)
    expect(isMiddleClick(new MouseEvent('click', { button: 0 }))).toBe(false)
  })
})
