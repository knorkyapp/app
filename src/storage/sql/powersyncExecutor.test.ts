// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import type { AbstractPowerSyncDatabase } from '@powersync/common'
import { createPowerSyncExecutor } from './powersyncExecutor'

/** Records what the executor asks a PowerSync database for. */
function fakeDb() {
  const calls: Array<[string, string, unknown[]]> = []
  const tx = {
    getAll: vi.fn(async (sql: string, params: unknown[]) => {
      calls.push(['tx.getAll', sql, params])
      return [{ n: 1 }]
    }),
    execute: vi.fn(async (sql: string, params: unknown[]) => {
      calls.push(['tx.execute', sql, params])
      return { rowsAffected: 2 }
    }),
  }
  const db = {
    getAll: vi.fn(async (sql: string, params: unknown[]) => {
      calls.push(['getAll', sql, params])
      return []
    }),
    writeTransaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  }
  return { db: db as unknown as AbstractPowerSyncDatabase, calls, raw: db }
}

describe('the PowerSync executor', () => {
  it('reads outside a transaction, with booleans as 0/1', async () => {
    const { db, calls } = fakeDb()
    await createPowerSyncExecutor(db).all('SELECT ?', [true])
    expect(calls).toEqual([['getAll', 'SELECT ?', [1]]])
  })

  it('runs a transaction in one PowerSync write transaction, savepoints included', async () => {
    const { db, calls, raw } = fakeDb()
    const result = await createPowerSyncExecutor(db).transaction(async (tx) => {
      const changed = await tx.run('UPDATE t SET x = ?', [false])
      await tx.savepoint(async (sp) => sp.all('SELECT 1'))
      return changed
    })
    expect(result).toBe(2)
    expect(raw.writeTransaction).toHaveBeenCalledTimes(1)
    expect(calls.map(([kind, sql]) => `${kind} ${sql}`)).toEqual([
      'tx.execute UPDATE t SET x = ?',
      'tx.execute SAVEPOINT sp_1',
      'tx.getAll SELECT 1',
      'tx.execute RELEASE SAVEPOINT sp_1',
    ])
    expect(calls[0][2]).toEqual([0])
  })
})
