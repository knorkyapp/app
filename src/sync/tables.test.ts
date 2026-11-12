// @vitest-environment node
import { describe, it, expect } from 'vitest'
import SCHEMA from '@/storage/schema.sql?raw'
import { FOREIGN_KEYS, SYNCED_TABLES } from './tables'

type Db = { exec(sql: string): void; prepare(sql: string): { all(...p: unknown[]): unknown[] } }
const { DatabaseSync } = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: 'node:sqlite'): { DatabaseSync: new (path: string) => Db } }
  }
).process.getBuiltinModule('node:sqlite')

describe('FOREIGN_KEYS', () => {
  it('lists every foreign key schema.sql declares between synced tables', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(SCHEMA)
    const synced = new Set<string>(SYNCED_TABLES)
    const declared = SYNCED_TABLES.flatMap((table) =>
      (
        db.prepare('SELECT "from", "table" FROM pragma_foreign_key_list(?)').all(table) as {
          from: string
          table: string
        }[]
      )
        .filter((k) => synced.has(k.table))
        .map((k) => `${table}.${k.from} -> ${k.table}`),
    )
    const listed = FOREIGN_KEYS.map(([t, c, p]) => `${t}.${c} -> ${p}`)
    expect([...listed].sort()).toEqual([...declared].sort())
  })
})
