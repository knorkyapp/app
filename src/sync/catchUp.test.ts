// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { catchUpState } from './catchUp'
import type { SyncStatusView } from './status'

const SINCE = Date.parse('2026-11-23T10:00:00Z')
const view = (over: Partial<SyncStatusView>): SyncStatusView => ({
  state: 'online',
  uploading: false,
  downloading: false,
  lastSyncedAt: null,
  pending: 0,
  rejections: 0,
  message: null,
  ...over,
})

describe('the launch catch-up', () => {
  it('waits while the sync has not reported, or not started yet', () => {
    expect(catchUpState(null, SINCE)).toBe('waiting')
    expect(catchUpState(view({ state: 'off' }), SINCE)).toBe('waiting')
    expect(catchUpState(view({ state: 'connecting' }), SINCE)).toBe('waiting')
  })

  it('does not count the copy’s own last sync from before the launch', () => {
    const old = view({ lastSyncedAt: '2026-11-20T08:00:00Z' })
    expect(catchUpState(old, SINCE)).toBe('waiting')
  })

  it('is caught up by a sync after the launch, once nothing more downloads', () => {
    const fresh = view({ lastSyncedAt: '2026-11-23T10:00:02Z' })
    expect(catchUpState({ ...fresh, downloading: true }, SINCE)).toBe('waiting')
    expect(catchUpState(fresh, SINCE)).toBe('caught-up')
  })

  it.each(['offline', 'paused', 'signin', 'stuck', 'switched'] as const)(
    'gives up while %s',
    (state) => {
      expect(catchUpState(view({ state }), SINCE)).toBe('cannot')
    },
  )
})
