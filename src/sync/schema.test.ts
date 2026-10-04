// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { Schema } from '@powersync/common'
import { openNodeDatabase } from '@/storage/sql/testing/nodeExecutor'
import { rawTable } from './schema'
import { SYNCED_TABLES, readColumns, type ColumnReader } from './tables'
// What the desktop's Rust sync schema (src-tauri/src/sync/schema.rs) handed
// PowerSync when the shared TypeScript one was written. Both platforms must
// configure sync identically: a difference here changes what a device
// downloads into, or what it uploads.
import fromRust from './__fixtures__/raw-tables.json'

/**
 * The two serialisers differ only in which defaults they spell out: Rust
 * writes every flag, JavaScript leaves out the ones that are off. Fill in the
 * defaults on both sides, so only a difference in meaning fails.
 */
function normalise(table: unknown): Record<string, unknown> {
  return {
    clear: null,
    include_metadata: false,
    include_old_only_when_changed: false,
    insert_only: false,
    local_only: false,
    ...(JSON.parse(JSON.stringify(table)) as Record<string, unknown>),
  }
}

function reader(): ColumnReader {
  const { db } = openNodeDatabase()
  return {
    getAll: async <T>(sql: string, params: unknown[] = []) =>
      db.prepare(sql).all(...(params as never[])) as T[],
  }
}

describe('the sync schema', () => {
  it('configures every synced table exactly as the desktop did', async () => {
    const columns = await readColumns(reader())
    const fromTs = SYNCED_TABLES.map((table) =>
      Schema.rawTableToJson({ name: table, ...rawTable(columns, table) }),
    )
    expect(fromTs.map(normalise)).toEqual(fromRust.map(normalise))
  })

  it('keeps _extra local and fills it from unknown server columns', async () => {
    const columns = await readColumns(reader())
    const table = rawTable(columns, 'tags')
    expect(table.schema?.syncedColumns).not.toContain('_extra')
    expect(table.schema?.syncedColumns).not.toContain('id')
    expect(table.put?.params.at(-1)).toBe('Rest')
    expect(table.put?.sql).toContain('ON CONFLICT(id) DO UPDATE')
    expect(table.put?.sql).not.toContain('OR REPLACE')
  })

  it('refuses a database without the app’s tables', async () => {
    const empty: ColumnReader = { getAll: async <T>() => [] as T[] }
    await expect(readColumns(empty)).rejects.toThrow('no workspaces table')
  })
})
