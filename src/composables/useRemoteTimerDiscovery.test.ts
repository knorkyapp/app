import { describe, it, expect, vi, afterEach } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useRemoteTimerDiscovery, DISCOVERY_INTERVAL_MS } from './useRemoteTimerDiscovery'

function host(isRunning: () => boolean, discover: () => Promise<void>) {
  return mount(
    defineComponent({
      setup() {
        useRemoteTimerDiscovery(isRunning, discover)
        return () => h('div')
      },
    }),
  )
}

afterEach(() => vi.useRealTimers())

describe('useRemoteTimerDiscovery', () => {
  it('discovers once on mount and then every interval while idle', async () => {
    vi.useFakeTimers()
    const discover = vi.fn().mockResolvedValue(undefined)
    const w = host(() => false, discover)
    expect(discover).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(DISCOVERY_INTERVAL_MS)
    expect(discover).toHaveBeenCalledTimes(2)
    w.unmount()
    await vi.advanceTimersByTimeAsync(DISCOVERY_INTERVAL_MS * 3)
    expect(discover).toHaveBeenCalledTimes(2)
  })

  it('stands down while a timer runs here — the heartbeat already re-reads', async () => {
    vi.useFakeTimers()
    const running = ref(true)
    const discover = vi.fn().mockResolvedValue(undefined)
    const w = host(() => running.value, discover)
    await vi.advanceTimersByTimeAsync(DISCOVERY_INTERVAL_MS * 2)
    expect(discover).not.toHaveBeenCalled()
    w.unmount()
  })

  it('leaves the database alone while a phone tab is hidden, and reads again once it is back', async () => {
    vi.useFakeTimers()
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14)')
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const discover = vi.fn().mockResolvedValue(undefined)
    const w = host(() => false, discover)
    await vi.advanceTimersByTimeAsync(DISCOVERY_INTERVAL_MS * 2)
    expect(discover).not.toHaveBeenCalled()

    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(discover).toHaveBeenCalledTimes(1)
    w.unmount()
    vi.restoreAllMocks()
  })

  it('discovers when the window becomes visible again', async () => {
    vi.useFakeTimers()
    const discover = vi.fn().mockResolvedValue(undefined)
    const w = host(() => false, discover)
    discover.mockClear()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(discover).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('does not beat when visibility changes to hidden', async () => {
    vi.useFakeTimers()
    const discover = vi.fn().mockResolvedValue(undefined)
    const w = host(() => false, discover)
    discover.mockClear()
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(discover).not.toHaveBeenCalled()
    w.unmount()
  })

  it('removes the visibilitychange listener on unmount', async () => {
    vi.useFakeTimers()
    const discover = vi.fn().mockResolvedValue(undefined)
    const w = host(() => false, discover)
    discover.mockClear()
    w.unmount()
    // A leaked listener would still call `discover` here, after the component
    // — and whatever it closed over — is supposed to be gone.
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(discover).not.toHaveBeenCalled()
  })

  it('swallows and logs a failing discovery instead of an unhandled rejection', async () => {
    vi.useFakeTimers()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const discover = vi.fn().mockRejectedValue(new Error('db gone'))
    const w = host(() => false, discover)
    await vi.advanceTimersByTimeAsync(0)
    expect(err).toHaveBeenCalled()
    w.unmount()
  })
})
