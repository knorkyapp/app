// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  MERGE_WINDOW_MS,
  SYNC_LOG_LIMIT,
  appendEvent,
  eventsBetween,
  type SyncLogEntry,
} from './syncLog'
import { offView, type SyncStatusView } from './status'

const view = (next: Partial<SyncStatusView>): SyncStatusView => ({ ...offView(), ...next })
const T0 = Date.parse('2026-10-21T10:00:00.000Z')

describe('eventsBetween', () => {
  it('opens with the first status, and its message when it has one', () => {
    expect(eventsBetween(null, view({ state: 'online' }))).toEqual([
      { kind: 'state', state: 'online' },
    ])
    expect(eventsBetween(null, view({ state: 'stuck', message: 'boom' }))).toEqual([
      { kind: 'state', state: 'stuck' },
      { kind: 'error', message: 'boom' },
    ])
  })

  it('says what changed between two views', () => {
    const before = view({ state: 'online', pending: 3, rejections: 0 })
    expect(
      eventsBetween(
        before,
        view({ state: 'offline', message: 'Failed to fetch', pending: 5, rejections: 0 }),
      ),
    ).toEqual([
      { kind: 'state', from: 'online', state: 'offline' },
      { kind: 'error', message: 'Failed to fetch' },
      { kind: 'queued', count: 2 },
    ])
    expect(
      eventsBetween(
        view({ state: 'online', message: 'x', pending: 5, rejections: 1 }),
        view({ state: 'online', pending: 1, rejections: 3 }),
      ),
    ).toEqual([
      { kind: 'errorCleared' },
      { kind: 'sent', count: 4 },
      { kind: 'rejected', count: 2 },
    ])
  })

  it('says nothing when only uploading or downloading flickers', () => {
    const a = view({ state: 'online', uploading: true })
    expect(eventsBetween(a, { ...a, uploading: false, downloading: true })).toEqual([])
  })
})

describe('appendEvent', () => {
  it('adds an entry with its time and id, and leaves the old list alone', () => {
    const log: SyncLogEntry[] = []
    const next = appendEvent(log, { kind: 'state', state: 'online' }, T0, 1)
    expect(log).toEqual([])
    expect(next).toEqual([
      { id: 1, at: '2026-10-21T10:00:00.000Z', kind: 'state', state: 'online' },
    ])
  })

  it('adds counting events of one kind close together into one', () => {
    let log = appendEvent([], { kind: 'queued', count: 1 }, T0, 1)
    log = appendEvent(log, { kind: 'queued', count: 2 }, T0 + MERGE_WINDOW_MS, 2)
    log = appendEvent(log, { kind: 'received' }, T0 + MERGE_WINDOW_MS, 3)
    log = appendEvent(log, { kind: 'received' }, T0 + MERGE_WINDOW_MS + 1, 4)
    expect(log.map((e) => [e.kind, e.count])).toEqual([
      ['queued', 3],
      ['received', 2],
    ])
  })

  it('keeps them apart when further apart, and never merges a status', () => {
    let log = appendEvent([], { kind: 'sent', count: 1 }, T0, 1)
    log = appendEvent(log, { kind: 'sent', count: 1 }, T0 + MERGE_WINDOW_MS + 1, 2)
    log = appendEvent(log, { kind: 'state', state: 'online' }, T0 + MERGE_WINDOW_MS + 1, 3)
    log = appendEvent(log, { kind: 'state', state: 'online' }, T0 + MERGE_WINDOW_MS + 1, 4)
    expect(log).toHaveLength(4)
  })

  it('keeps only the newest entries', () => {
    let log: SyncLogEntry[] = []
    for (let i = 0; i < SYNC_LOG_LIMIT + 3; i++) {
      log = appendEvent(log, { kind: 'state', state: 'online' }, T0 + i, i)
    }
    expect(log).toHaveLength(SYNC_LOG_LIMIT)
    expect(log[0].id).toBe(3)
  })
})
