import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  RELOAD_DEBOUNCE_MS,
  RELOAD_MAX_WAIT_MS,
  SYNC_APPLIED_EVENT,
  SYNC_STATUS_EVENT,
} from './sync'
import { __setSyncBackend } from '@/platform'
import { createDesktopSyncBackend } from '@/platform/desktopSyncBackend'
import { signedOutBackend } from '@/platform/testing/signedOutBackend'

// These tests drive the stores against the desktop's Rust commands (`invoke`
// is mocked below), so they use the desktop's sync backend rather than the
// signed-out stand-in every test starts with.
beforeEach(() => __setSyncBackend(createDesktopSyncBackend()))

type Handler<T = unknown> = (event: { payload: T }) => void
type Answer = unknown | (() => unknown)

let answers: Record<string, Answer> = {}
let calls: Array<{ cmd: string; args?: Record<string, unknown> }> = []
let handlers: Record<string, Handler> = {}
let listenCalls: string[] = []
let listenShouldFail: Record<string, boolean> = {}

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    calls.push({ cmd, args })
    const answer = answers[cmd]
    if (typeof answer === 'function') return (answer as () => unknown)()
    if (answer === undefined) throw new Error(`unexpected command: ${cmd}`)
    return answer
  }),
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: Handler) => {
    if (listenShouldFail[event]) throw new Error(`could not subscribe to ${event}`)
    listenCalls.push(event)
    handlers[event] = handler
    return vi.fn()
  }),
}))

let tauri = true
vi.mock('@/storage', () => ({ isTauri: () => tauri }))

const timerDiscover = vi.fn().mockResolvedValue(undefined)
vi.mock('./timer', () => ({
  useTimerStore: () => ({ discover: timerDiscover }),
}))

const reloadSynced = vi.fn().mockResolvedValue(undefined)
// `null` by default: no fingerprint to compare, so every checkpoint reloads.
const fingerprint = vi.fn<() => Promise<Record<string, string> | null>>().mockResolvedValue(null)
vi.mock('./reloadSynced', () => ({
  reloadSynced: (...args: unknown[]) => reloadSynced(...args),
  syncedDataFingerprint: () => fingerprint(),
}))

async function freshStore() {
  const { useSyncStore } = await import('./sync')
  return useSyncStore()
}

const OFF = {
  state: 'off',
  uploading: false,
  downloading: false,
  lastSyncedAt: null,
  pending: 0,
  rejections: 0,
  message: null,
} as const

function fire<T>(event: string, payload: T) {
  const handler = handlers[event]
  if (!handler) throw new Error(`nothing subscribed to ${event}`)
  handler({ payload })
}

describe('sync store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    answers = { sync_status: OFF, sync_rejections: [] }
    calls = []
    handlers = {}
    listenCalls = []
    listenShouldFail = {}
    tauri = true
    timerDiscover.mockClear()
    reloadSynced.mockClear()
    fingerprint.mockReset().mockResolvedValue(null)
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /**
   * The point of this store existing on a build with no Tauri bridge at all
   * (a browser tab, or every test that doesn't set up the mocks above): every
   * action must resolve quietly rather than reach for `invoke`, which would
   * throw or hang without a bridge to answer it.
   */
  it('signed out, reads nothing and refuses what needs an account', async () => {
    __setSyncBackend(signedOutBackend())
    const sync = await freshStore()

    await sync.load()
    expect(sync.status?.state).toBe('off')
    expect(await sync.firstSyncPending()).toBe(false)
    await sync.loadRejections()
    expect(sync.rejections).toEqual([])
    expect(await sync.history('tasks', 'row-1')).toEqual([])
    await expect(sync.prepare()).rejects.toThrow('not signed in')
    await expect(sync.enable('connect')).rejects.toThrow('not signed in')

    expect(calls).toHaveLength(0)
  })

  it('restores a kept change through the backend, then reloads the list and the stores', async () => {
    answers.sync_restore_rejection = null
    const sync = await freshStore()

    await sync.restore(7)

    expect(calls).toContainEqual({ cmd: 'sync_restore_rejection', args: { id: 7 } })
    expect(calls.map((c) => c.cmd)).toContain('sync_rejections')
    expect(reloadSynced).toHaveBeenCalledTimes(1)
    expect(sync.revision).toBe(1)
  })

  it('restores several kept changes, then reloads the list and the stores once', async () => {
    answers.sync_restore_rejection = null
    const sync = await freshStore()

    const n = await sync.restoreMany(async (restoreOne) => {
      await restoreOne(7)
      await restoreOne(8)
      return 2
    })

    expect(n).toBe(2)
    const restored = calls.filter((c) => c.cmd === 'sync_restore_rejection')
    expect(restored.map((c) => c.args)).toEqual([{ id: 7 }, { id: 8 }])
    expect(reloadSynced).toHaveBeenCalledTimes(1)
    expect(sync.revision).toBe(1)
  })

  it('subscribes to both events, then asks for the current status, then loads rejections', async () => {
    answers.sync_rejections = [{ id: 1, tableName: 'tasks', rowId: 'r1' }]
    const sync = await freshStore()

    await sync.load()

    expect(listenCalls).toEqual([SYNC_STATUS_EVENT, SYNC_APPLIED_EVENT])
    expect(calls.map((c) => c.cmd)).toEqual(['sync_status', 'sync_rejections'])
    expect(sync.status).toEqual(OFF)
    expect(sync.rejections).toEqual([{ id: 1, tableName: 'tasks', rowId: 'r1' }])
  })

  it('does not subscribe a second time when load() runs again', async () => {
    const sync = await freshStore()

    await sync.load()
    await sync.load()

    expect(listenCalls).toHaveLength(2) // one status + one applied listener, not two of each
    expect(calls.filter((c) => c.cmd === 'sync_status')).toHaveLength(1)
  })

  /**
   * `subscribed` must flip only once both listeners are actually in place —
   * otherwise a failed first subscription would look like a successful one
   * to the guard above, and a retry through a later `load()` call could
   * never happen.
   */
  it('leaves itself unsubscribed, and eligible to retry, when a listener fails', async () => {
    listenShouldFail[SYNC_STATUS_EVENT] = true
    const sync = await freshStore()

    await expect(sync.load()).rejects.toThrow('could not subscribe')
    expect(sync.status).toBeNull()
    expect(calls).toHaveLength(0) // never got as far as asking for the status

    listenShouldFail[SYNC_STATUS_EVENT] = false
    await sync.load()
    expect(sync.status).toEqual(OFF)
  })

  it('updates status on a sync-status event', async () => {
    const sync = await freshStore()
    await sync.load()

    const online = { ...OFF, state: 'online', lastSyncedAt: '2026-09-29T10:00:00.000Z' }
    fire(SYNC_STATUS_EVENT, online)

    expect(sync.status).toEqual(online)
  })

  it('reloads the rejections list when the event says their count rose', async () => {
    const sync = await freshStore()
    await sync.load()
    answers.sync_rejections = [{ id: 2, tableName: 'tasks', rowId: 'r2' }]

    fire(SYNC_STATUS_EVENT, { ...OFF, rejections: 1 })
    await vi.advanceTimersByTimeAsync(0) // let the fire-and-forget loadRejections() settle

    expect(sync.rejections).toEqual([{ id: 2, tableName: 'tasks', rowId: 'r2' }])
  })

  it('does not reload rejections again when their count does not rise', async () => {
    const sync = await freshStore()
    await sync.load()
    calls.length = 0 // clear the load-time sync_rejections call

    fire(SYNC_STATUS_EVENT, { ...OFF, state: 'online' })
    await vi.advanceTimersByTimeAsync(0)

    expect(calls.some((c) => c.cmd === 'sync_rejections')).toBe(false)
  })

  it('reloads every synced store, discovers a remote timer, and bumps revision on sync-applied', async () => {
    const sync = await freshStore()
    await sync.load()
    expect(sync.revision).toBe(0)

    fire(SYNC_APPLIED_EVENT, null)
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)

    expect(reloadSynced).toHaveBeenCalledTimes(1)
    expect(timerDiscover).toHaveBeenCalledTimes(1)
    expect(sync.revision).toBe(1)
  })

  it('logs rather than throws when a reload fails', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    reloadSynced.mockRejectedValueOnce(new Error('db gone'))
    const sync = await freshStore()
    await sync.load()

    fire(SYNC_APPLIED_EVENT, null)
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)
    await vi.advanceTimersByTimeAsync(0)

    expect(err).toHaveBeenCalled()
    expect(sync.revision).toBe(0) // the failed reload never bumped it
    err.mockRestore()
  })

  it('only re-reads the running timers when a checkpoint left the fingerprint unchanged', async () => {
    fingerprint.mockResolvedValue({ tasks: 'a', notes: 'n' })
    const sync = await freshStore()
    await sync.load()

    fire(SYNC_APPLIED_EVENT, null)
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)
    fire(SYNC_APPLIED_EVENT, null) // a heartbeat: same fingerprint
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)

    expect(reloadSynced).toHaveBeenCalledTimes(1)
    expect(timerDiscover).toHaveBeenCalledTimes(2)
    expect(sync.revision).toBe(1)

    fingerprint.mockResolvedValue({ tasks: 'b', notes: 'n' }) // a real change
    fire(SYNC_APPLIED_EVENT, null)
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)

    expect(reloadSynced).toHaveBeenCalledTimes(2)
    expect(sync.revision).toBe(2)
    // the first time everything, then only what moved
    expect(reloadSynced.mock.calls[0][0]).toBeNull()
    expect([...reloadSynced.mock.calls[1][0]]).toEqual(['tasks'])
    expect(sync.reloadedAny(['tasks', 'time_entries'])).toBe(true)
    expect(sync.reloadedAny(['notes'])).toBe(false)
  })

  it('reloads again after a failed reload, even with an unchanged fingerprint', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    fingerprint.mockResolvedValue({ tasks: 'a', notes: 'n' })
    reloadSynced.mockRejectedValueOnce(new Error('db gone'))
    const sync = await freshStore()
    await sync.load()

    fire(SYNC_APPLIED_EVENT, null)
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)
    fire(SYNC_APPLIED_EVENT, null)
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)

    expect(reloadSynced).toHaveBeenCalledTimes(2)
    expect(sync.revision).toBe(1)
    err.mockRestore()
  })

  /** Pinned clock: two events inside the debounce window collapse into one reload. */
  it('debounces two events within the window into a single reload', async () => {
    const sync = await freshStore()
    await sync.load()

    fire(SYNC_APPLIED_EVENT, null)
    await vi.advanceTimersByTimeAsync(200)
    fire(SYNC_APPLIED_EVENT, null) // restarts the window rather than adding a second one

    await vi.advanceTimersByTimeAsync(200)
    expect(reloadSynced).not.toHaveBeenCalled() // 400ms since the first, 200ms since the second

    await vi.advanceTimersByTimeAsync(300)
    expect(reloadSynced).toHaveBeenCalledTimes(1)
    expect(timerDiscover).toHaveBeenCalledTimes(1)
  })

  it('reloads once per event outside the debounce window', async () => {
    const sync = await freshStore()
    await sync.load()

    fire(SYNC_APPLIED_EVENT, null)
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)
    fire(SYNC_APPLIED_EVENT, null)
    await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)

    expect(reloadSynced).toHaveBeenCalledTimes(2)
  })

  /**
   * Plain trailing debounce alone would never fire while events keep
   * arriving inside the window — fine for a bounded burst, but a continuous
   * stream (several people editing at once) would then never reload at all.
   */
  it('reloads at least once every RELOAD_MAX_WAIT_MS under a continuous stream of events', async () => {
    const sync = await freshStore()
    await sync.load()

    // An event every 200ms — always well inside RELOAD_DEBOUNCE_MS, so plain
    // trailing debounce would keep pushing the reload back forever.
    for (let elapsed = 0; elapsed < RELOAD_MAX_WAIT_MS; elapsed += 200) {
      fire(SYNC_APPLIED_EVENT, null)
      await vi.advanceTimersByTimeAsync(200)
    }

    expect(reloadSynced).toHaveBeenCalledTimes(1)
  })

  describe('the web launch catch-up', () => {
    const syncedNow = () => ({ ...OFF, state: 'online', lastSyncedAt: new Date().toISOString() })

    it('waits for a sync after the launch, then for the reload that shows it', async () => {
      const sync = await freshStore()
      await sync.load()
      sync.beginCatchUp()
      // the copy's own last sync, from before the launch: not news
      fire(SYNC_STATUS_EVENT, { ...OFF, state: 'online', lastSyncedAt: '2026-01-01T00:00:00Z' })
      expect(sync.catchingUp).toBe(true)

      await vi.advanceTimersByTimeAsync(100)
      fire(SYNC_STATUS_EVENT, { ...syncedNow(), downloading: true })
      fire(SYNC_STATUS_EVENT, syncedNow())
      fire(SYNC_APPLIED_EVENT, null)
      expect(sync.catchingUp).toBe(true) // the screens still hold the old data
      await vi.advanceTimersByTimeAsync(0)
      expect(reloadSynced).toHaveBeenCalledTimes(1)
      expect(sync.catchingUp).toBe(false)
    })

    /** The whole first sync is in: no burst is left to wait for. */
    it('reads the first sync at once, not after the debounce', async () => {
      const sync = await freshStore()
      await sync.load()
      sync.beginCatchUp()
      await vi.advanceTimersByTimeAsync(100)
      fire(SYNC_STATUS_EVENT, syncedNow())
      fire(SYNC_APPLIED_EVENT, null)
      await vi.advanceTimersByTimeAsync(0)
      expect(reloadSynced).toHaveBeenCalledTimes(1)
      expect(sync.catchingUp).toBe(false)

      // and later changes wait for their burst again
      fire(SYNC_APPLIED_EVENT, null)
      await vi.advanceTimersByTimeAsync(0)
      expect(reloadSynced).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)
      expect(reloadSynced).toHaveBeenCalledTimes(2)
    })

    it('ends after a reload that found nothing new, too', async () => {
      fingerprint.mockResolvedValue({ tasks: 'same', notes: 'n' })
      const sync = await freshStore()
      await sync.load()
      fire(SYNC_APPLIED_EVENT, null)
      await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)
      sync.beginCatchUp()
      await vi.advanceTimersByTimeAsync(100)
      fire(SYNC_STATUS_EVENT, syncedNow())
      fire(SYNC_APPLIED_EVENT, null)
      await vi.advanceTimersByTimeAsync(RELOAD_DEBOUNCE_MS)
      expect(reloadSynced).toHaveBeenCalledTimes(1) // only the first
      expect(sync.catchingUp).toBe(false)
      fingerprint.mockResolvedValue(null)
    })

    it('holds the screens from the start, until there is something to wait for or not', async () => {
      const sync = await freshStore()
      sync.holdScreens()
      expect(sync.catchingUp).toBe(true)
      sync.endCatchUp()
      expect(sync.catchingUp).toBe(false)
    })

    it('stops waiting when the sync cannot arrive', async () => {
      const sync = await freshStore()
      await sync.load()
      sync.beginCatchUp()
      fire(SYNC_STATUS_EVENT, { ...OFF, state: 'connecting' })
      expect(sync.catchingUp).toBe(true)
      fire(SYNC_STATUS_EVENT, { ...OFF, state: 'offline' })
      expect(sync.catchingUp).toBe(false)
    })

    it('shows the copy after the time limit at the latest', async () => {
      const { CATCH_UP_LIMIT_MS } = await import('@/sync/catchUp')
      const sync = await freshStore()
      await sync.load()
      sync.beginCatchUp()
      await vi.advanceTimersByTimeAsync(CATCH_UP_LIMIT_MS - 1)
      expect(sync.catchingUp).toBe(true)
      await vi.advanceTimersByTimeAsync(1)
      expect(sync.catchingUp).toBe(false)
    })
  })

  describe('firstSyncPending', () => {
    it('asks the Rust command and forwards its answer', async () => {
      answers.sync_first_sync_pending = true
      const sync = await freshStore()

      expect(await sync.firstSyncPending()).toBe(true)
      expect(calls).toEqual([{ cmd: 'sync_first_sync_pending', args: undefined }])
    })

    it('forwards false too', async () => {
      answers.sync_first_sync_pending = false
      const sync = await freshStore()

      expect(await sync.firstSyncPending()).toBe(false)
    })
  })

  it('forwards the choice to sync_enable', async () => {
    answers.sync_enable = null
    const sync = await freshStore()
    await sync.enable('upload')
    expect(calls).toEqual([{ cmd: 'sync_enable', args: { choice: 'upload' } }])
  })

  it('forwards force to sync_disable and sync_reset', async () => {
    answers.sync_disable = null
    answers.sync_reset = null
    const sync = await freshStore()
    await sync.disable(true)
    await sync.reset(false)
    expect(calls).toEqual([
      { cmd: 'sync_disable', args: { force: true } },
      { cmd: 'sync_reset', args: { force: false } },
    ])
  })

  it('dismisses a rejection locally after the command succeeds', async () => {
    answers.sync_rejections = [
      { id: 1, tableName: 'tasks', rowId: 'a' },
      { id: 2, tableName: 'tasks', rowId: 'b' },
    ]
    answers.sync_dismiss_rejection = null
    const sync = await freshStore()
    await sync.loadRejections()

    await sync.dismiss(1)

    expect(sync.rejections.map((r) => r.id)).toEqual([2])
    expect(calls).toContainEqual({ cmd: 'sync_dismiss_rejection', args: { id: 1 } })
  })

  it('fetches a row history', async () => {
    const record = { seq: 1, deviceId: 'd1', operation: 'PATCH', status: 'applied', appliedAt: 't' }
    answers.sync_history = [record]
    const sync = await freshStore()

    const result = await sync.history('tasks', 'row-1')

    expect(result).toEqual([record])
    expect(calls).toContainEqual({
      cmd: 'sync_history',
      args: { table: 'tasks', rowId: 'row-1' },
    })
  })

  it('logs what happens to sync: status, queue, landed changes, resync', async () => {
    const sync = await freshStore()
    await sync.load()
    fire(SYNC_STATUS_EVENT, { ...OFF, state: 'online', pending: 2 })
    fire(SYNC_APPLIED_EVENT, null)
    fire(SYNC_STATUS_EVENT, { ...OFF, state: 'offline', message: 'Failed to fetch', pending: 2 })
    answers.sync_reset = null
    await sync.resync()
    expect(sync.events.map((e) => [e.kind, e.state ?? e.count ?? e.message ?? null])).toEqual([
      ['state', 'off'],
      ['state', 'online'],
      ['queued', 2],
      ['received', 1],
      ['state', 'offline'],
      ['error', 'Failed to fetch'],
      ['resyncStarted', null],
      ['resyncDone', null],
    ])
    expect(sync.events.every((e) => !Number.isNaN(Date.parse(e.at)))).toBe(true)
  })

  it('logs a resync that failed, with why', async () => {
    answers.sync_reset = () => {
      throw new Error('server down')
    }
    const sync = await freshStore()
    await sync.resync()
    expect(sync.events.slice(-1)[0]).toMatchObject({ kind: 'resyncFailed', message: 'server down' })
  })

  it('does not log a resync that asks about waiting changes as failed', async () => {
    answers.sync_reset = () => {
      throw new Error('PENDING:3')
    }
    const sync = await freshStore()
    await sync.resync()
    expect(sync.resyncPending).toBe(3)
    expect(sync.events.map((e) => e.kind)).toEqual(['resyncStarted'])
  })

  it('asks the platform for the sync details', async () => {
    answers.sync_diagnostics = { platform: 'desktop', queue: { total: 0, entries: [] } }
    const sync = await freshStore()
    expect(await sync.diagnostics()).toMatchObject({ platform: 'desktop' })
    expect(calls).toContainEqual({ cmd: 'sync_diagnostics', args: undefined })
  })

  describe('resync', () => {
    it('resyncs and leaves nothing pending', async () => {
      answers.sync_reset = null
      const sync = await freshStore()

      await sync.resync()

      expect(calls).toEqual([{ cmd: 'sync_reset', args: { force: false } }])
      expect(sync.resyncPending).toBeNull()
      expect(sync.resyncError).toBeNull()
    })

    it('remembers waiting changes instead of throwing, then forces', async () => {
      answers.sync_reset = () => {
        throw 'PENDING:4'
      }
      const sync = await freshStore()

      await sync.resync()
      expect(sync.resyncPending).toBe(4)
      expect(sync.resyncError).toBeNull()

      answers.sync_reset = null
      await sync.resync(true)
      expect(calls.map((c) => c.args)).toEqual([{ force: false }, { force: true }])
      expect(sync.resyncPending).toBeNull()
    })

    it('keeps any other failure as an error', async () => {
      answers.sync_reset = () => {
        throw 'sync is not on'
      }
      const sync = await freshStore()

      await sync.resync()

      expect(sync.resyncError).toBe('sync is not on')
      expect(sync.resyncPending).toBeNull()
    })

    /** The status bar and Settings share it: two clicks, one resync. */
    it('runs one resync at a time', async () => {
      let release: () => void = () => {}
      answers.sync_reset = () => new Promise<null>((r) => (release = () => r(null)))
      const sync = await freshStore()

      const first = sync.resync()
      const second = sync.resync()
      await second
      await vi.waitFor(() => expect(calls).toHaveLength(1))
      release()
      await first

      expect(calls).toHaveLength(1)
      expect(sync.resyncBusy).toBe(false)
    })

    it('cancel closes the pending question', async () => {
      answers.sync_reset = () => {
        throw 'PENDING:1'
      }
      const sync = await freshStore()
      await sync.resync()

      sync.cancelResync()

      expect(sync.resyncPending).toBeNull()
    })
  })
})
