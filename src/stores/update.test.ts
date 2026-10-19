import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { APP_SLUG } from '@/config/app'

type Handler = (e: { payload: unknown }) => void
const handlers = new Map<string, Handler>()
const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, h: Handler) => {
    handlers.set(name, h)
    return () => handlers.delete(name)
  }),
}))
let desktop = true
vi.mock('@/storage', () => ({ isTauri: () => desktop }))

import { useUpdateStore, UPDATE_CHECK_INTERVAL_MS } from './update'

const READY = { state: 'ready', version: '0.2.0' }

function backend(over: Record<string, (args?: unknown) => unknown> = {}) {
  const calls: Record<string, (args?: unknown) => unknown> = {
    update_status: () => ({ currentVersion: '0.1.0', enabled: true, view: { state: 'idle' } }),
    update_check: () => ({ state: 'idle' }),
    update_install: () => undefined,
    ...over,
  }
  invoke.mockImplementation(async (cmd: string, args?: unknown) => {
    const call = calls[cmd]
    if (!call) throw new Error(`unexpected command ${cmd}`)
    return call(args)
  })
}

describe('update store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    invoke.mockReset()
    handlers.clear()
    desktop = true
  })
  afterEach(() => {
    useUpdateStore().stop()
    vi.useRealTimers()
  })

  it('never checks in the web app', async () => {
    desktop = false
    backend()
    await useUpdateStore().start()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('never checks in a development build', async () => {
    backend({
      update_status: () => ({ currentVersion: '0.1.0', enabled: false, view: { state: 'idle' } }),
    })
    await useUpdateStore().start()
    expect(invoke).not.toHaveBeenCalledWith('update_check')
  })

  it('checks at launch and every four hours', async () => {
    backend()
    await useUpdateStore().start()
    expect(invoke.mock.calls.filter(([c]) => c === 'update_check')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(invoke.mock.calls.filter(([c]) => c === 'update_check')).toHaveLength(2)
  })

  it('follows the state Rust reports', async () => {
    backend()
    const store = useUpdateStore()
    await store.start()
    handlers.get(`${APP_SLUG}://update-state`)!({ payload: READY })
    expect(store.view).toEqual(READY)
    expect(store.currentVersion).toBe('0.1.0')
  })

  it('a failed background check shows nothing', async () => {
    backend({
      update_check: () => {
        throw 'offline'
      },
    })
    const store = useUpdateStore()
    await store.start()
    expect(store.view).toEqual({ state: 'idle' })
    expect(store.lastCheck).toBeNull()
  })

  it('a failed manual check says why', async () => {
    backend({
      update_check: () => {
        throw 'offline'
      },
    })
    const store = useUpdateStore()
    await store.start()
    await store.check(true)
    expect(store.lastCheck).toEqual({ kind: 'failed', error: 'offline' })
  })

  it('a manual check with nothing new says up to date', async () => {
    backend()
    const store = useUpdateStore()
    await store.start()
    await store.check(true)
    expect(store.lastCheck).toEqual({ kind: 'upToDate' })
  })

  it('install runs once, however often it is asked', async () => {
    backend({
      update_status: () => ({ currentVersion: '0.1.0', enabled: true, view: READY }),
      // Rust answers a check with the view it holds
      update_check: () => READY,
    })
    const store = useUpdateStore()
    await store.start()
    await Promise.all([store.install(), store.install()])
    expect(invoke.mock.calls.filter(([c]) => c === 'update_install')).toHaveLength(1)
  })

  it('install does nothing unless an update is ready', async () => {
    backend()
    const store = useUpdateStore()
    await store.start()
    await store.install()
    expect(invoke).not.toHaveBeenCalledWith('update_install')
  })
})
