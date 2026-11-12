// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { ApiError } from './api'
import {
  IDLE_SNAPSHOT,
  STUCK_AFTER_MS,
  StatusTracker,
  classifyError,
  statusView,
  type StatusSnapshot,
  type SyncError,
} from './status'

const refused = classifyError(new ApiError('refused', 'missing header', 400))
const signInRefused = classifyError(
  new ApiError('unauthorized', 'the sync server did not accept the sign-in'),
)
const offline = classifyError(new TypeError('Failed to fetch'))
const brokenCheckpoint: SyncError = { message: 'SQLite: constraint failed', kind: 'persistent' }

const active = (over: Partial<StatusSnapshot> = {}): StatusSnapshot => ({
  ...IDLE_SNAPSHOT,
  active: true,
  ...over,
})

const s = (secs: number) => secs * 1000

describe('the sync status', () => {
  it('derives every state, with paused, off, sign-in and stuck taking precedence', () => {
    const online = active({ connected: true })
    const broken = { ...online, downloadError: brokenCheckpoint }
    const cannotReach = active({ downloadError: offline })
    const wedged = { ...online, uploadError: refused, downloading: true }
    const signedOut = active({ downloadError: signInRefused })
    const twoMin = STUCK_AFTER_MS
    const justUnder = STUCK_AFTER_MS - 1000
    const cases: Array<[string, StatusSnapshot, boolean, number | null, string]> = [
      ['signed out', IDLE_SNAPSHOT, false, null, 'off'],
      ['paused while off', IDLE_SNAPSHOT, true, null, 'paused'],
      ['just asked to connect', active(), false, null, 'connecting'],
      ['connected', online, false, null, 'online'],
      ['downloading', { ...online, downloading: true }, false, null, 'online'],
      ['cannot reach the server', cannotReach, false, null, 'offline'],
      ['a broken checkpoint, briefly', broken, false, justUnder, 'online'],
      ['a broken checkpoint for two minutes', broken, false, twoMin, 'stuck'],
      ['uploads wedged, downloads look healthy', wedged, false, twoMin, 'stuck'],
      ['paused wins over stuck', broken, true, twoMin, 'paused'],
      ['paused wins over offline', cannotReach, true, null, 'paused'],
      ['paused wins over online', online, true, null, 'paused'],
      ['the sign-in was refused', signedOut, false, null, 'signin'],
      ['sign in wins over stuck', signedOut, false, twoMin, 'signin'],
      ['paused wins over sign in', signedOut, true, null, 'paused'],
    ]
    for (const [name, snapshot, paused, age, expected] of cases) {
      expect(statusView(snapshot, 0, 0, paused, age).state, name).toBe(expected)
    }
  })

  it('carries the counts, the activity and the error', () => {
    const snapshot = active({
      connected: true,
      uploading: true,
      downloading: true,
      uploadError: refused,
      lastSyncedAt: '2026-09-29T10:00:00.000Z',
    })
    expect(statusView(snapshot, 7, 2, false, null)).toEqual({
      state: 'online',
      uploading: true,
      downloading: true,
      lastSyncedAt: '2026-09-29T10:00:00.000Z',
      pending: 7,
      rejections: 2,
      message: 'missing header',
    })
    // the download error is the one shown when there are both
    expect(statusView({ ...snapshot, downloadError: offline }, 0, 0, false, null).message).toBe(
      'Failed to fetch',
    )
  })

  it('shows no activity while off, but keeps the counts', () => {
    const view = statusView(
      { ...IDLE_SNAPSHOT, uploading: true, downloading: true },
      3,
      1,
      false,
      null,
    )
    expect(view).toMatchObject({
      state: 'off',
      uploading: false,
      downloading: false,
      pending: 3,
      rejections: 1,
    })
  })

  it('sorts errors by what waiting does for them', () => {
    const withStatus = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status })
    const cases: Array<[unknown, string]> = [
      [new TypeError('Failed to fetch'), 'transient'],
      [Object.assign(new Error('timed out'), { name: 'TimeoutError' }), 'transient'],
      [withStatus(503), 'transient'],
      [withStatus(429), 'transient'],
      [new ApiError('retryable', '502: bad gateway', 502), 'transient'],
      [new ApiError('unauthorized', 'signed out'), 'signin'],
      [withStatus(401), 'signin'],
      [withStatus(403), 'signin'],
      [new ApiError('refused', 'missing header', 400), 'persistent'],
      [new ApiError('upgrade-required', 'too old', 426), 'persistent'],
      [new Error('SQLite: constraint failed'), 'persistent'],
      [withStatus(400), 'persistent'],
    ]
    for (const [error, kind] of cases) {
      expect(classifyError(error).kind, String(error)).toBe(kind)
    }
  })

  it('says to sign in again, not to resync, however long the refusal lasts', () => {
    const view = statusView(
      active({ downloadError: signInRefused }),
      0,
      0,
      false,
      STUCK_AFTER_MS * 10,
    )
    expect(view.state).toBe('signin')
    expect(view.message).toBe('sign out and sign in again to keep syncing')
  })
})

describe('the status tracker', () => {
  it('says stuck only after two minutes of a persistent error', () => {
    const broken = active({ connected: true, downloadError: brokenCheckpoint })
    const healthy = active({ connected: true })
    const tracker = new StatusTracker(null)
    const at = (snapshot: StatusSnapshot, secs: number) =>
      tracker.step(snapshot, 0, 0, false, s(secs)).view.state
    expect(at(broken, 0)).toBe('online')
    expect(at(broken, 119)).toBe('online')
    expect(at(broken, 120)).toBe('stuck')
    expect(at(healthy, 121)).toBe('online')
    expect(at(broken, 122)).toBe('online')
    expect(at(broken, 241)).toBe('online')
    expect(at(broken, 242)).toBe('stuck')
  })

  it('never turns being offline into stuck', () => {
    const tracker = new StatusTracker(null)
    const cannotReach = active({ downloadError: offline })
    tracker.step(cannotReach, 0, 0, false, 0)
    expect(tracker.step(cannotReach, 0, 0, false, s(3600)).view.state).toBe('offline')
  })

  it('counts wedged uploads toward stuck too', () => {
    const wedged = active({ connected: true, downloading: true, uploadError: refused })
    const tracker = new StatusTracker(null)
    tracker.step(wedged, 5, 0, false, 0)
    const { view } = tracker.step(wedged, 5, 0, false, STUCK_AFTER_MS)
    expect(view.state).toBe('stuck')
    expect(view.message).toBe('missing header')
  })

  const flickering = (wedged: StatusSnapshot): StatusSnapshot[] => [
    wedged,
    { ...wedged, uploadError: null, uploading: true },
    { ...wedged, uploadError: null, uploading: false },
  ]

  it('sees uploads wedged behind a flickering error as stuck after two minutes', () => {
    const wedged = active({ connected: true, uploadError: refused })
    const tracker = new StatusTracker(null)
    let last = null
    for (let i = 0, secs = 0; secs <= 120; i++, secs += 5) {
      const { view } = tracker.step(flickering(wedged)[i % 3], 5, 0, false, s(secs))
      if (secs < 120) expect(view.state, `at ${secs}s`).toBe('online')
      last = view
    }
    expect(last!.state).toBe('stuck')
    expect(last!.message).toBe('missing header')
    expect(tracker.step(flickering(wedged)[2], 5, 0, false, s(125)).view.state).toBe('stuck')
  })

  it('resets the upload clock when the queue shrinks, not when it grows', () => {
    const wedged = active({ connected: true, uploadError: refused })
    const retrying = flickering(wedged)[1]
    const tracker = new StatusTracker(null)
    tracker.step(wedged, 5, 0, false, s(0))
    tracker.step(retrying, 4, 0, false, s(100))
    expect(tracker.step(wedged, 4, 0, false, s(130)).view.state).toBe('online')
    expect(tracker.step(wedged, 4, 0, false, s(249)).view.state).toBe('online')
    expect(tracker.step(wedged, 4, 0, false, s(250)).view.state).toBe('stuck')

    const growing = new StatusTracker(null)
    growing.step(wedged, 5, 0, false, s(0))
    growing.step(retrying, 6, 0, false, s(60))
    expect(growing.step(wedged, 7, 0, false, s(120)).view.state).toBe('stuck')
    const { view } = growing.step(retrying, 0, 0, false, s(121))
    expect(view.state).toBe('online')
    expect(view.message).toBeNull()
  })

  it('stops the upload clock on an offline upload error', () => {
    const wedged = active({ connected: true, uploadError: refused })
    const unreachable = { ...wedged, uploadError: classifyError(new ApiError('retryable', 'down')) }
    const tracker = new StatusTracker(null)
    tracker.step(wedged, 5, 0, false, 0)
    tracker.step(unreachable, 5, 0, false, s(60))
    expect(tracker.step(wedged, 5, 0, false, STUCK_AFTER_MS).view.state).toBe('online')
  })

  it('reports applied once per new last-synced time, not for the one it started with', () => {
    const at = (stamp: string | null) => active({ connected: true, lastSyncedAt: stamp })
    const tracker = new StatusTracker('2026-01-01T00:00:00.000Z')
    expect(tracker.step(at('2026-01-01T00:00:00.000Z'), 0, 0, false, 0).applied).toBe(false)
    expect(tracker.step(at('2026-01-01T00:01:00.000Z'), 0, 0, false, 1).applied).toBe(true)
    expect(tracker.step(at('2026-01-01T00:01:00.000Z'), 0, 0, false, 2).applied).toBe(false)
    expect(tracker.step(at(null), 0, 0, false, 3).applied).toBe(false)
  })
})
