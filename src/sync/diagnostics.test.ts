// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { ErrorSince, QUEUE_LIMIT, queueDetails } from './diagnostics'
import { IDLE_SNAPSHOT, type StatusSnapshot } from './status'
import { openFakePowerSync } from './testing/fakePowerSync'

const snapshot = (next: Partial<StatusSnapshot>): StatusSnapshot => ({
  ...IDLE_SNAPSHOT,
  active: true,
  ...next,
})

describe('ErrorSince', () => {
  it('keeps the time an error first showed until it goes', () => {
    const since = new ErrorSince()
    const failing = snapshot({ downloadError: { message: 'offline', kind: 'transient' } })
    expect(since.step(failing, 't1').downloadError?.since).toBe('t1')
    const other = since.step(
      snapshot({ downloadError: { message: 'a 400', kind: 'persistent' } }),
      't2',
    )
    expect(other.downloadError).toEqual({ message: 'a 400', kind: 'persistent', since: 't1' })
    expect(since.step(snapshot({}), 't3').downloadError).toBeNull()
    expect(since.step(failing, 't4').downloadError?.since).toBe('t4')
  })

  it('times download and upload errors apart', () => {
    const since = new ErrorSince()
    const wedged = { message: 'wedged', kind: 'persistent' as const }
    since.step(snapshot({ uploadError: wedged }), 't1')
    const d = since.step(
      snapshot({ uploadError: wedged, downloadError: { message: 'x', kind: 'transient' } }),
      't2',
    )
    expect(d.uploadError?.since).toBe('t1')
    expect(d.downloadError?.since).toBe('t2')
    expect(d.observedAt).toBe('t2')
  })
})

describe('queueDetails', () => {
  it('lists the oldest entries, counts them all, and keeps one it cannot read', async () => {
    const ps = await openFakePowerSync()
    const insert = ps.raw.prepare('INSERT INTO ps_crud (tx_id, data) VALUES (?, ?)')
    insert.run(1, JSON.stringify({ op: 'PUT', type: 'tasks', id: 't1', data: { title: 'A' } }))
    insert.run(2, JSON.stringify({ op: 'DELETE', type: 'projects', id: 'p1' }))
    insert.run(3, 'not json')
    const q = await queueDetails(ps.sql)
    expect(q.total).toBe(3)
    expect(q.entries.map((e) => [e.op, e.table, e.rowId, e.txId])).toEqual([
      ['PUT', 'tasks', 't1', 1],
      ['DELETE', 'projects', 'p1', 2],
      ['?', '?', '?', 3],
    ])
    expect(q.entries[0].data).toEqual({ title: 'A' })
    expect(q.entries[1].data).toBeNull()
  })

  it('lists at most its limit', async () => {
    const ps = await openFakePowerSync()
    const insert = ps.raw.prepare('INSERT INTO ps_crud (tx_id, data) VALUES (?, ?)')
    for (let i = 0; i < QUEUE_LIMIT + 5; i++) {
      insert.run(i, JSON.stringify({ op: 'PATCH', type: 'tasks', id: `t${i}` }))
    }
    const q = await queueDetails(ps.sql)
    expect(q.total).toBe(QUEUE_LIMIT + 5)
    expect(q.entries).toHaveLength(QUEUE_LIMIT)
    expect(q.entries[0].rowId).toBe('t0')
  })
})
