// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createTestSqlRepository } from './testing/testRepository'

// Two devices offline can each write a row for the same day. Only the SQL
// store can hold that (sync writes it), so only it is tested for it here.
describe('working days that sync brought twice', () => {
  function withTwoRowsForOneDay() {
    let n = 0
    const repo = createTestSqlRepository({
      clock: { nowIso: () => '2026-10-09T13:00:00.000Z' },
      ids: { next: () => `local-${++n}` },
    })
    const insert = repo.database.prepare(
      `INSERT INTO working_days (id, day, working, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    )
    insert.run('a', '2026-10-05', 0, '2026-10-09T10:00:00.000Z', '2026-10-09T10:00:00.000Z')
    insert.run('b', '2026-10-05', 1, '2026-10-09T11:00:00.000Z', '2026-10-09T11:00:00.000Z')
    return repo
  }

  it('lists the day once, as the row written last says', async () => {
    const days = await withTwoRowsForOneDay().listWorkingDays()
    expect(days.map((d) => [d.id, d.working])).toEqual([['b', true]])
  })

  it('a change brings every row of the day along, and adds none', async () => {
    const repo = withTwoRowsForOneDay()
    const saved = await repo.setWorkingDay('2026-10-05', false)
    expect(saved.working).toBe(false)
    const rows = repo.database
      .prepare('SELECT id, working, updated_at FROM working_days ORDER BY id')
      .all()
    expect(rows).toEqual([
      // already a day off: left as it was
      { id: 'a', working: 0, updated_at: '2026-10-09T10:00:00.000Z' },
      { id: 'b', working: 0, updated_at: '2026-10-09T13:00:00.000Z' },
    ])
  })

  it('a deleted row does not count', async () => {
    const repo = withTwoRowsForOneDay()
    repo.database.prepare(`UPDATE working_days SET deleted_at = updated_at WHERE id = 'b'`).run()
    const days = await repo.listWorkingDays()
    expect(days.map((d) => [d.id, d.working])).toEqual([['a', false]])
  })
})
