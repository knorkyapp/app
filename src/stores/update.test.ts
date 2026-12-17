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
const notes = vi.hoisted(() => ({ saved: () => {}, waiting: false }))
vi.mock('@/notes/quitSave', () => ({
  saveNotesBeforeQuit: () =>
    notes.waiting ? new Promise<void>((resolve) => (notes.saved = resolve)) : Promise.resolve(),
}))

import { useSettingsStore } from '@/stores/settings'
import { useUpdateStore, UPDATE_CHECK_INTERVAL_MS, FOCUS_CHECK_GAP_MS } from './update'

const READY = { state: 'ready', version: '0.2.0' }
const AVAILABLE = { state: 'available', version: '0.2.0' }
const count = (cmd: string) => invoke.mock.calls.filter(([c]) => c === cmd).length

function backend(over: Record<string, (args?: unknown) => unknown> = {}) {
  const calls: Record<string, (args?: unknown) => unknown> = {
    update_status: () => ({ currentVersion: '0.1.0', enabled: true, view: { state: 'idle' } }),
    update_check: () => ({ state: 'idle' }),
    update_install: () => undefined,
    update_download: () => READY,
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

  it('checks at launch and on the hourly schedule', async () => {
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

  it('saves the open notes before the installer closes the app', async () => {
    backend({
      update_status: () => ({ currentVersion: '0.1.0', enabled: true, view: READY }),
      update_check: () => READY,
    })
    const store = useUpdateStore()
    await store.start()
    notes.waiting = true
    const installing = store.install()
    await vi.advanceTimersByTimeAsync(0)
    expect(count('update_install')).toBe(0)
    notes.saved()
    await installing
    notes.waiting = false
    expect(count('update_install')).toBe(1)
  })

  it('install does nothing unless an update is ready', async () => {
    backend()
    const store = useUpdateStore()
    await store.start()
    await store.install()
    expect(invoke).not.toHaveBeenCalledWith('update_install')
  })

  it('checks every hour', () => {
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(60 * 60 * 1000)
  })

  it('announces a new version without downloading it', async () => {
    backend({ update_check: () => AVAILABLE })
    const store = useUpdateStore()
    await store.start()
    expect(store.view).toEqual(AVAILABLE)
    expect(count('update_download')).toBe(0)
  })

  it('downloads on request, once however often it is asked', async () => {
    backend({ update_check: () => AVAILABLE })
    const store = useUpdateStore()
    await store.start()
    await Promise.all([store.download(), store.download()])
    expect(count('update_download')).toBe(1)
    expect(store.view).toEqual(READY)
  })

  it('downloads nothing unless a new version is announced', async () => {
    backend()
    const store = useUpdateStore()
    await store.start()
    await store.download()
    expect(count('update_download')).toBe(0)
  })

  it('downloads at once when automatic downloads are on', async () => {
    backend({ update_check: () => AVAILABLE })
    useSettingsStore().autoDownloadUpdates = true
    await useUpdateStore().start()
    expect(count('update_download')).toBe(1)
  })

  it('downloads an announced update when automatic downloads are switched on', async () => {
    backend({ update_check: () => AVAILABLE })
    const store = useUpdateStore()
    await store.start()
    expect(count('update_download')).toBe(0)
    useSettingsStore().autoDownloadUpdates = true
    await vi.waitFor(() => expect(count('update_download')).toBe(1))
  })

  it('a failed download announces the update again', async () => {
    backend({
      update_check: () => AVAILABLE,
      update_download: () => {
        throw 'network down'
      },
    })
    const store = useUpdateStore()
    await store.start()
    await store.download()
    expect(store.view).toEqual(AVAILABLE)
  })

  it('checks when the window comes back, at most once in ten minutes', async () => {
    backend()
    await useUpdateStore().start()
    expect(count('update_check')).toBe(1)
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(count('update_check')).toBe(1))
    await vi.advanceTimersByTimeAsync(FOCUS_CHECK_GAP_MS)
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(count('update_check')).toBe(2))
  })
})
