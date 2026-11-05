import { afterEach, describe, expect, it, vi } from 'vitest'
import { isWindowsDesktop } from './desktopPlatform'

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Edg/130'
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16'

function on(userAgent: string, desktop: boolean) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  if (desktop)
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
}

describe('isWindowsDesktop', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  })

  it('is true in the desktop app on Windows', () => {
    on(WINDOWS, true)
    expect(isWindowsDesktop()).toBe(true)
  })

  it('is false in the desktop app on Linux', () => {
    on(LINUX, true)
    expect(isWindowsDesktop()).toBe(false)
  })

  it('is false in a browser on Windows', () => {
    on(WINDOWS, false)
    expect(isWindowsDesktop()).toBe(false)
  })
})
