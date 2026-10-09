import { describe, it, expect } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openFakePowerSync } from './testing/fakePowerSync'
import { syncSqlOver } from './testing/fakeSyncDb'
import {
  checkSchema,
  rebuildForSchema,
  schemaFingerprint,
  stampSchema,
  SCHEMA_UPDATE_REASON,
} from './schemaStamp'

// Through `process.getBuiltinModule`: Vite 5 cannot resolve `node:sqlite`.
const { DatabaseSync: Database } = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: 'node:sqlite'): typeof import('node:sqlite') }
  }
).process.getBuiltinModule('node:sqlite')

async function count(sql: { getAll: <T>(q: string) => Promise<T[]> }, table: string) {
  const [row] = await sql.getAll<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)
  return row.n
}

function addWorkspace(raw: DatabaseSync, id = 'w1') {
  raw
    .prepare(
      "INSERT INTO workspaces (id, name, color, created_at, updated_at) VALUES (?, 'W', '#000000', 'x', 'x')",
    )
    .run(id)
}

describe('schema stamp', () => {
  it('ignores comments: editing one does not force a rebuild', () => {
    const sql = 'CREATE TABLE a (id TEXT); -- a note\nCREATE TABLE b (id TEXT);'
    expect(schemaFingerprint(sql)).toBe(
      schemaFingerprint('-- other words\nCREATE TABLE a (id TEXT);\nCREATE TABLE b (id TEXT);'),
    )
    expect(schemaFingerprint(sql)).not.toBe(schemaFingerprint('CREATE TABLE a (id TEXT, x INT);'))
  })

  it('calls a database with no app tables fresh', async () => {
    const raw = new Database(':memory:')
    expect(await checkSchema(syncSqlOver(raw))).toBe('fresh')
  })

  it('calls a stamped database current', async () => {
    const fake = await openFakePowerSync()
    await stampSchema(fake.sql)
    expect(await checkSchema(fake.sql)).toBe('current')
  })

  /** Every browser database from before the stamp: rebuilt once. */
  it('calls a database with tables but no stamp outdated', async () => {
    const fake = await openFakePowerSync()
    expect(await checkSchema(fake.sql)).toBe('outdated')
  })

  it('calls a database stamped from another schema outdated', async () => {
    const fake = await openFakePowerSync()
    await stampSchema(fake.sql)
    await fake.sql.execute('UPDATE local_schema SET fingerprint = ?', ['older'])
    expect(await checkSchema(fake.sql)).toBe('outdated')
  })
})

describe('rebuildForSchema', () => {
  it('starts over from the server: rows and sync state gone, stamp current', async () => {
    const fake = await openFakePowerSync()
    addWorkspace(fake.raw)
    fake.markSynced()

    const kept = await rebuildForSchema(fake.db)

    expect(kept).toBe(0)
    expect(await count(fake.sql, 'workspaces')).toBe(0)
    expect(await count(fake.sql, 'ps_sync_state')).toBe(0) // downloads everything again
    expect(await checkSchema(fake.sql)).toBe('current')
  })

  /** Unsent changes cannot be uploaded in the old shape: they are kept, not lost. */
  it('keeps changes not yet uploaded in the not-saved list, with the row as it was', async () => {
    const fake = await openFakePowerSync()
    addWorkspace(fake.raw)
    fake.queue({ op: 'PUT', type: 'workspaces', id: 'w1', data: { name: 'W' } })

    const kept = await rebuildForSchema(fake.db)

    expect(kept).toBe(1)
    const [rejection] = await fake.sql.getAll<{
      code: number
      reason: string
      local_row: string
    }>('SELECT code, reason, local_row FROM sync_rejections')
    expect(rejection.code).toBe(0)
    expect(rejection.reason).toBe(SCHEMA_UPDATE_REASON)
    expect(JSON.parse(rejection.local_row)).toMatchObject({ id: 'w1', name: 'W' })
    expect(await count(fake.sql, 'ps_crud')).toBe(0)
  })

  /** A browser that ran a build from before a table existed: the upgrade must not need it. */
  it('rebuilds a database built before a synced table was added', async () => {
    const fake = await openFakePowerSync()
    addWorkspace(fake.raw)
    fake.raw.exec('DROP TABLE breaks')
    fake.queue({ op: 'PUT', type: 'workspaces', id: 'w1', data: { name: 'W' } })

    const kept = await rebuildForSchema(fake.db)

    expect(kept).toBe(1)
    expect(await count(fake.sql, 'breaks')).toBe(0) // the table exists again
    expect(await checkSchema(fake.sql)).toBe('current')
  })
})
