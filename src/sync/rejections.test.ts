// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { CrudEntry } from '@powersync/common'
import { dismissRejection, listRejections, recordRejections, snapshotRow } from './rejections'
import { openFakeSyncDb } from './testing/fakeSyncDb'

const edit = (name: string) =>
  ({ op: 'PATCH', table: 'workspaces', id: 'w1', opData: { name } }) as unknown as CrudEntry

async function withWorkspace() {
  const db = await openFakeSyncDb()
  db.raw.exec(
    `INSERT INTO workspaces (id, name, color, hourly_rate_cents, created_at, updated_at, _extra)
     VALUES ('w1', 'Kunde A', '#000000', 9000, 'now', 'now', '{"x":1}')`,
  )
  return db
}

describe('the rejection log', () => {
  it('records the same refusal once while it is undismissed', async () => {
    const db = await withWorkspace()
    await recordRejections(db.sql, db.columns, [
      { entry: edit('refused'), code: 400, reason: 'bad' },
    ])
    await recordRejections(db.sql, db.columns, [
      { entry: edit('refused'), code: 400, reason: 'bad' },
    ])
    expect(await listRejections(db.sql, true)).toHaveLength(1)
  })

  it('records it again once dismissed, or when the data differs', async () => {
    const db = await withWorkspace()
    await recordRejections(db.sql, db.columns, [{ entry: edit('a'), code: 400, reason: 'bad' }])
    const [first] = await listRejections(db.sql, false)
    await dismissRejection(db.sql, first.id)
    await recordRejections(db.sql, db.columns, [{ entry: edit('a'), code: 400, reason: 'bad' }])
    await recordRejections(db.sql, db.columns, [{ entry: edit('b'), code: 400, reason: 'bad' }])
    expect(await listRejections(db.sql, true)).toHaveLength(3)
  })

  it('snapshots every column but _extra; a missing row or unsynced table is null', async () => {
    const db = await withWorkspace()
    const snapshot = JSON.parse((await snapshotRow(db.sql, db.columns, 'workspaces', 'w1'))!)
    expect(Object.keys(snapshot).sort()).toEqual(
      db.columns
        .get('workspaces')!
        .map((c) => c.name)
        .filter((n) => n !== '_extra')
        .sort(),
    )
    expect(snapshot).toMatchObject({ id: 'w1', name: 'Kunde A', hourly_rate_cents: 9000 })
    expect(await snapshotRow(db.sql, db.columns, 'workspaces', 'nope')).toBeNull()
    expect(await snapshotRow(db.sql, db.columns, 'sync_rejections', '1')).toBeNull()
  })

  it('lists newest first and hides dismissed ones unless asked', async () => {
    const db = await withWorkspace()
    await recordRejections(db.sql, db.columns, [
      { entry: edit('a'), code: 400, reason: 'first' },
      { entry: edit('b'), code: 400, reason: 'second' },
    ])
    const [newest, oldest] = await listRejections(db.sql, false)
    expect([newest.reason, oldest.reason]).toEqual(['second', 'first'])
    await dismissRejection(db.sql, oldest.id)
    expect((await listRejections(db.sql, false)).map((r) => r.reason)).toEqual(['second'])
    expect(await listRejections(db.sql, true)).toHaveLength(2)
  })

  it('keeps the first dismissal time, and refuses an unknown id', async () => {
    const db = await withWorkspace()
    await recordRejections(db.sql, db.columns, [{ entry: edit('a'), code: 400, reason: 'x' }])
    const [r] = await listRejections(db.sql, false)
    await dismissRejection(db.sql, r.id)
    db.raw.prepare('UPDATE sync_rejections SET dismissed_at = ? WHERE id = ?').run('first', r.id)
    await dismissRejection(db.sql, r.id)
    expect((await listRejections(db.sql, true))[0].dismissedAt).toBe('first')
    await expect(dismissRejection(db.sql, 999)).rejects.toThrow('no rejected change with id 999')
  })
})
