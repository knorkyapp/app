// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createTestSqlRepository } from './testing/testRepository'
import { createMemoryAdapter } from '../memoryAdapter'

function sqlRepo() {
  let n = 0
  return createTestSqlRepository({
    clock: { nowIso: () => '2026-10-31T13:00:00.000Z' },
    ids: { next: () => `local-${++n}` },
  })
}

describe.each([
  ['sql', () => sqlRepo()],
  ['memory', () => createMemoryAdapter()],
])('account settings (%s)', (_, make) => {
  it('a setting never written reads as null', async () => {
    expect(await make().getAccountSetting('breaks_enabled')).toBeNull()
  })

  it('reads back what was written, and the latest write', async () => {
    const repo = make()
    await repo.setAccountSetting('breaks_enabled', true)
    expect(await repo.getAccountSetting('breaks_enabled')).toBe(true)
    await repo.setAccountSetting('breaks_enabled', false)
    expect(await repo.getAccountSetting('breaks_enabled')).toBe(false)
  })
})

// Two devices offline can each write a row for the same setting. Only the SQL
// store can hold that (sync writes it), so only it is tested for it here.
describe('an account setting that sync brought twice', () => {
  function withTwoRows() {
    const repo = sqlRepo()
    const insert = repo.database.prepare(
      `INSERT INTO account_settings (id, name, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    )
    insert.run(
      'a',
      'breaks_enabled',
      'false',
      '2026-10-31T10:00:00.000Z',
      '2026-10-31T10:00:00.000Z',
    )
    insert.run(
      'b',
      'breaks_enabled',
      'true',
      '2026-10-31T11:00:00.000Z',
      '2026-10-31T11:00:00.000Z',
    )
    return repo
  }

  it('reads as the row written last says', async () => {
    expect(await withTwoRows().getAccountSetting('breaks_enabled')).toBe(true)
  })

  it('a change brings every row along, and adds none', async () => {
    const repo = withTwoRows()
    await repo.setAccountSetting('breaks_enabled', false)
    const rows = repo.database
      .prepare('SELECT id, value, updated_at FROM account_settings ORDER BY id')
      .all()
    expect(rows).toEqual([
      // already false: left as it was
      { id: 'a', value: 'false', updated_at: '2026-10-31T10:00:00.000Z' },
      { id: 'b', value: 'false', updated_at: '2026-10-31T13:00:00.000Z' },
    ])
  })

  it('a deleted row does not count', async () => {
    const repo = withTwoRows()
    repo.database
      .prepare(`UPDATE account_settings SET deleted_at = updated_at WHERE id = 'b'`)
      .run()
    expect(await repo.getAccountSetting('breaks_enabled')).toBe(false)
  })

  it('a value that is not JSON reads as null', async () => {
    const repo = sqlRepo()
    repo.database
      .prepare(
        `INSERT INTO account_settings (id, name, value, created_at, updated_at) VALUES ('x', 'breaks_enabled', 'oops', 'now', 'now')`,
      )
      .run()
    expect(await repo.getAccountSetting('breaks_enabled')).toBeNull()
  })
})
