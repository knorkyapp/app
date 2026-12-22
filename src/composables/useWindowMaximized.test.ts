// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

const h = vi.hoisted(() => ({
  desktop: true,
  isMaximized: vi.fn(),
  onResized: vi.fn(),
  unlisten: vi.fn(),
}))
vi.mock('@/storage', () => ({ isTauri: () => h.desktop }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ isMaximized: h.isMaximized, onResized: h.onResized }),
}))

import { useWindowMaximized } from './useWindowMaximized'

function start() {
  const scope = effectScope()
  return { scope, maximized: scope.run(() => useWindowMaximized())! }
}

describe('useWindowMaximized', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.desktop = true
    h.isMaximized.mockResolvedValue(false)
    h.onResized.mockResolvedValue(h.unlisten)
  })

  it('is true at once when the window starts maximized', async () => {
    h.isMaximized.mockResolvedValue(true)
    const { maximized } = start()
    await vi.waitFor(() => expect(maximized.value).toBe(true))
  })

  it('follows the window when it is maximized and restored', async () => {
    const { maximized } = start()
    await vi.waitFor(() => expect(h.isMaximized).toHaveBeenCalled())
    const resized = h.onResized.mock.calls[0]![0] as () => Promise<void>

    h.isMaximized.mockResolvedValue(true)
    await resized()
    expect(maximized.value).toBe(true)

    h.isMaximized.mockResolvedValue(false)
    await resized()
    expect(maximized.value).toBe(false)
  })

  it('stops listening when its component goes', async () => {
    const { scope } = start()
    await vi.waitFor(() => expect(h.isMaximized).toHaveBeenCalled())
    scope.stop()
    expect(h.unlisten).toHaveBeenCalledTimes(1)
  })

  it('stops listening when its component goes before the listener is ready', async () => {
    const { scope } = start()
    scope.stop()
    await vi.waitFor(() => expect(h.unlisten).toHaveBeenCalledTimes(1))
  })

  it('asks no window on the web', async () => {
    h.desktop = false
    const { maximized } = start()
    await new Promise((resolve) => setTimeout(resolve))
    expect(maximized.value).toBe(false)
    expect(h.onResized).not.toHaveBeenCalled()
  })
})
