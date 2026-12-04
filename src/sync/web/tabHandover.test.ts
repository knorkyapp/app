import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { DATABASE_FILE_LOCK } from './databaseFile'
import {
  RELEASE_FILE_EVERY_MS,
  restingInBackground,
  STAND_BY_AFTER_HIDDEN_MS,
  startTabHandover,
  type TabEnvironment,
  type TabSync,
} from './tabHandover'

/** Two or more tabs on one channel, each with its own visibility. */
function browser() {
  const tabs: Array<{ listeners: Array<(e: MessageEvent) => void> }> = []
  function tab(visibility: DocumentVisibilityState) {
    const self = { listeners: [] as Array<(e: MessageEvent) => void> }
    tabs.push(self)
    let onVisibility: (() => void) | null = null
    const doc = {
      visibilityState: visibility,
      addEventListener: (_: string, fn: () => void) => (onVisibility = fn),
      removeEventListener: () => (onVisibility = null),
    }
    const releaseFile = vi.fn()
    const env = {
      document: doc,
      channel: {
        // a BroadcastChannel never delivers to its own sender
        postMessage: (data: unknown) =>
          tabs
            .filter((t) => t !== self)
            .forEach((t) => t.listeners.forEach((l) => l({ data } as MessageEvent))),
        addEventListener: (_: string, fn: (e: MessageEvent) => void) => self.listeners.push(fn),
        close: () => (self.listeners = []),
      },
      fileChannel: { postMessage: releaseFile, close: vi.fn() },
    } as unknown as TabEnvironment
    const sync: TabSync = { standBy: vi.fn(async () => {}), takeOver: vi.fn(async () => {}) }
    const show = (state: DocumentVisibilityState) => {
      doc.visibilityState = state
      onVisibility?.()
    }
    return { sync, env, show, releaseFile }
  }
  return { tab }
}

describe('the tab hand-over', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a tab opened in view tells the others to stand by, and keeps sync itself', () => {
    const b = browser()
    const first = b.tab('visible')
    startTabHandover(first.sync, first.env)
    const second = b.tab('visible')
    startTabHandover(second.sync, second.env)
    expect(first.sync.standBy).toHaveBeenCalledTimes(1)
    expect(second.sync.standBy).not.toHaveBeenCalled()
  })

  it('a tab opened in the background stands by and takes nothing', () => {
    const b = browser()
    const first = b.tab('visible')
    startTabHandover(first.sync, first.env)
    const background = b.tab('hidden')
    startTabHandover(background.sync, background.env)
    expect(background.sync.standBy).toHaveBeenCalledTimes(1)
    expect(background.releaseFile).toHaveBeenCalled()
    expect(first.sync.standBy).not.toHaveBeenCalled()
  })

  it('a tab coming into view takes over from the one that synced', () => {
    const b = browser()
    const first = b.tab('visible')
    startTabHandover(first.sync, first.env)
    const second = b.tab('hidden')
    startTabHandover(second.sync, second.env)
    first.show('hidden')
    second.show('visible')
    expect(second.sync.takeOver).toHaveBeenCalledTimes(1)
    expect(first.sync.standBy).toHaveBeenCalledTimes(1)
  })

  it('a hidden tab lets go of the database file at once and keeps doing so', () => {
    const only = browser().tab('visible')
    startTabHandover(only.sync, only.env)
    expect(only.releaseFile).not.toHaveBeenCalled()

    only.show('hidden')
    expect(only.releaseFile).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(RELEASE_FILE_EVERY_MS)
    expect(only.releaseFile).toHaveBeenCalledTimes(2)
  })

  it('a hidden tab goes on syncing for a moment, then stands by', () => {
    const only = browser().tab('visible')
    startTabHandover(only.sync, only.env)
    only.show('hidden')
    vi.advanceTimersByTime(STAND_BY_AFTER_HIDDEN_MS - 1)
    expect(only.sync.standBy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(only.sync.standBy).toHaveBeenCalledTimes(1)
  })

  it('coming back in time stops all of it, and takes over after a stand-by', () => {
    const only = browser().tab('visible')
    startTabHandover(only.sync, only.env)
    only.show('hidden')
    only.show('visible')
    only.releaseFile.mockClear()
    vi.advanceTimersByTime(STAND_BY_AFTER_HIDDEN_MS)
    expect(only.sync.standBy).not.toHaveBeenCalled()
    expect(only.releaseFile).not.toHaveBeenCalled()

    only.show('hidden')
    vi.advanceTimersByTime(STAND_BY_AFTER_HIDDEN_MS)
    only.show('visible')
    expect(only.sync.takeOver).toHaveBeenCalledTimes(2)
  })

  it('stops its timers when it is stopped', () => {
    const only = browser().tab('visible')
    const stop = startTabHandover(only.sync, only.env)
    only.show('hidden')
    stop()
    only.releaseFile.mockClear()
    vi.advanceTimersByTime(STAND_BY_AFTER_HIDDEN_MS)
    expect(only.sync.standBy).not.toHaveBeenCalled()
    expect(only.releaseFile).not.toHaveBeenCalled()
  })
})

describe('restingInBackground', () => {
  const ANDROID = 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0.0.0 Mobile Safari/537.36 EdgA/130.0'
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36'

  function inBrowser(userAgent: string, visibility: DocumentVisibilityState) {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility)
    vi.stubGlobal('SharedWorker', class {})
  }
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('is true only for a hidden tab in a browser that may stop it', () => {
    inBrowser(ANDROID, 'hidden')
    expect(restingInBackground()).toBe(true)
    inBrowser(ANDROID, 'visible')
    expect(restingInBackground()).toBe(false)
    inBrowser(WINDOWS, 'hidden')
    expect(restingInBackground()).toBe(false)
  })
})

describe('the database file channel', () => {
  it('has the name the installed wa-sqlite uses', () => {
    const sources = import.meta.glob<string>(
      '/node_modules/.pnpm/@journeyapps+wa-sqlite@*/node_modules/@journeyapps/wa-sqlite/src/examples/OPFSCoopSyncVFS.js',
      { query: '?raw', import: 'default', eager: true, exhaustive: true },
    )
    expect(Object.keys(sources).length).toBeGreaterThan(0)
    for (const source of Object.values(sources)) {
      // wa-sqlite 2.0.10 puts an optional prefix in front of the name. It is
      // empty unless PowerSync is given a storage bucket, which the app never
      // does, so the name stays `ahp:<path>`.
      const plain = source.includes('new BroadcastChannel(`ahp:${path}`)')
      const prefixed =
        source.includes('new BroadcastChannel(`ahp:${this.options.prefix}${path}`)') &&
        /prefix: '',/.test(source)
      expect(plain || prefixed).toBe(true)
    }
    expect(DATABASE_FILE_LOCK).toMatch(/^ahp:\//)
  })
})
