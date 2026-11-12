// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { explain } from './explain'
import { offView, type SyncStatusView } from './status'

const view = (next: Partial<SyncStatusView>): SyncStatusView => ({ ...offView(), ...next })

describe('explain', () => {
  it.each([
    [{ state: 'off' }, 'off', 'off', 'account'],
    [{ state: 'connecting' }, 'connecting', null, null],
    [{ state: 'online' }, 'synced', null, null],
    [{ state: 'online', uploading: true }, 'moving', null, null],
    [{ state: 'online', pending: 2 }, 'waiting', null, null],
    [{ state: 'offline' }, 'offline', 'offline', null],
    [{ state: 'paused' }, 'paused', 'paused', null],
    [{ state: 'signin' }, 'signin', 'signin', 'account'],
    [{ state: 'stuck' }, 'stuck', 'stuck', 'resync'],
    [{ state: 'switched' }, 'switched', 'switched', 'account'],
    [{ state: 'elsewhere' }, 'elsewhere', 'elsewhere', null],
  ] as const)('%o: %s, advice %s, action %s', (status, what, advice, action) => {
    expect(explain(view(status))).toEqual({ explain: what, advice, action })
  })
})
