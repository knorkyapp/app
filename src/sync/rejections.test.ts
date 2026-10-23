// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { CrudEntry } from '@powersync/common'
import {
  NOTHING_TO_RESTORE,
  PARENT_MISSING,
  dismissRejection,
  listRejections,
  recordRejections,
  recordWithSnapshots,
  restoreRejection,
  snapshotRow,
} from './rejections'
import { openFakeSyncDb } from './testing/fakeSyncDb'
import { openFakePowerSync } from './testing/fakePowerSync'
import { installTriggers } from './triggers'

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

describe('restoring a kept change', () => {
  /** The fake core's CRUD triggers, so a restore queues as a real write would. */
  async function withTriggers(seed?: string) {
    const fake = await openFakePowerSync()
    // a row from before: not a change this device made
    if (seed) fake.raw.exec(seed)
    await installTriggers(fake.sql, fake.columns)
    return fake
  }
  const kept = (table: string, id: string, op: string, data: object, localRow: string | null) => ({
    entry: { op, table, id, opData: data } as unknown as CrudEntry,
    code: 0,
    reason: 'schema-update',
    localRow,
  })
  const queued = (fake: Awaited<ReturnType<typeof withTriggers>>) =>
    fake.queued().map((q) => JSON.parse(q.data) as { op: string; type: string; id: string })

  it('puts a row that is gone back from its snapshot, queued for upload, and dismisses every kept change of it', async () => {
    const fake = await withTriggers()
    // from an older build, with a column this one does not have
    const snapshot = JSON.stringify({
      id: 'w1',
      name: 'Kunde A',
      color: '#000000',
      created_at: 'x',
      updated_at: 'y',
      old_column: 'ignored',
    })
    await recordWithSnapshots(fake.sql, [
      kept('workspaces', 'w1', 'PUT', { name: 'K' }, snapshot),
      kept('workspaces', 'w1', 'PATCH', { name: 'Kunde A' }, snapshot),
    ])
    const [newest] = await listRejections(fake.sql, false)

    await restoreRejection(fake.sql, fake.columns, newest.id)

    expect(await fake.sql.getAll('SELECT id, name FROM workspaces')).toEqual([
      { id: 'w1', name: 'Kunde A' },
    ])
    expect(queued(fake)).toMatchObject([{ op: 'PUT', type: 'workspaces', id: 'w1' }])
    expect(await listRejections(fake.sql, false)).toEqual([])
    expect(await listRejections(fake.sql, true)).toHaveLength(2)
  })

  it('gives a row still here the snapshot’s values', async () => {
    const fake = await withTriggers(
      "INSERT INTO workspaces (id, name, color, created_at, updated_at) VALUES ('w1', 'now', '#000000', 'x', 'y')",
    )
    const snapshot = JSON.stringify({ id: 'w1', name: 'before', color: '#000000' })
    await recordWithSnapshots(fake.sql, [
      kept('workspaces', 'w1', 'PATCH', { name: 'before' }, snapshot),
    ])
    const [r] = await listRejections(fake.sql, false)

    await restoreRejection(fake.sql, fake.columns, r.id)

    expect(await fake.sql.getAll('SELECT name FROM workspaces')).toEqual([{ name: 'before' }])
    const [change] = fake.queued().map((q) => JSON.parse(q.data))
    expect(change).toMatchObject({
      op: 'PATCH',
      type: 'workspaces',
      id: 'w1',
      data: { name: 'before' },
    })
    expect(await listRejections(fake.sql, false)).toEqual([])
  })

  it('refuses one without a snapshot, and an unknown id', async () => {
    const fake = await withTriggers()
    await recordWithSnapshots(fake.sql, [kept('workspaces', 'w9', 'DELETE', {}, null)])
    const [r] = await listRejections(fake.sql, false)

    await expect(restoreRejection(fake.sql, fake.columns, r.id)).rejects.toThrow(NOTHING_TO_RESTORE)
    await expect(restoreRejection(fake.sql, fake.columns, 999)).rejects.toThrow(
      'no rejected change with id 999',
    )
    expect(queued(fake)).toEqual([])
  })

  it('refuses a row whose parent is not here, naming the parent, and keeps the change listed', async () => {
    const fake = await withTriggers()
    const snapshot = JSON.stringify({ id: 'p1', name: 'P', workspace_id: 'gone', client_id: null })
    await recordWithSnapshots(fake.sql, [kept('projects', 'p1', 'PUT', { name: 'P' }, snapshot)])
    const [r] = await listRejections(fake.sql, false)

    await expect(restoreRejection(fake.sql, fake.columns, r.id)).rejects.toThrow(
      `${PARENT_MISSING}:workspaces`,
    )

    expect(await fake.sql.getAll('SELECT id FROM projects')).toEqual([])
    expect(await listRejections(fake.sql, false)).toHaveLength(1)
  })
})
