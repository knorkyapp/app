// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createTestSqlRepository } from '@/storage/sql/testing/testRepository'
import { seedLargeDemo } from './largeDemo'

const SMALL = {
  clients: 2,
  projectsPerClient: 2,
  tasksPerProject: 5,
  entries: 40,
  notes: 10,
  years: 2,
}
const NOW = new Date('2026-06-15T12:00:00.000Z')
const EVER = { from: '1970-01-01T00:00:00.000Z', to: '2999-01-01T00:00:00.000Z' }

async function seeded() {
  const repo = createTestSqlRepository()
  await seedLargeDemo(repo, SMALL, NOW)
  return {
    tasks: await repo.listTasks({ includeDone: true }),
    entries: await repo.listEntries(EVER),
    notes: await repo.listNotes(),
  }
}

describe('seedLargeDemo', () => {
  it('writes the amounts asked for, over the years, none in the future', async () => {
    const { tasks, entries, notes } = await seeded()
    expect(tasks).toHaveLength(20)
    expect(tasks.some((t) => t.done) && tasks.some((t) => !t.done)).toBe(true)
    expect(entries).toHaveLength(40)
    expect(entries.every((e) => e.endTime! < NOW.toISOString())).toBe(true)
    expect(entries[0].startTime < '2024-08').toBe(true)
    expect(notes).toHaveLength(10)
  })

  it('writes the same each time, so two measurements compare', async () => {
    const [a, b] = [await seeded(), await seeded()]
    const shape = (s: typeof a) => [
      s.tasks.map((t) => [t.title, t.done]),
      s.entries.map((e) => [e.startTime, e.durationMs]),
      s.notes.map((n) => [n.title, n.body]),
    ]
    expect(shape(b)).toEqual(shape(a))
  })
})
