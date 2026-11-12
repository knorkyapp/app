// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { onlyTidies } from './tidyOnly'

const workspace = { id: 'w1', name: 'Work', inDailyTotal: true, archived: false, deletedAt: null }

describe('onlyTidies', () => {
  it('lets "in daily total", archiving and deleting through', () => {
    expect(onlyTidies({ ...workspace, inDailyTotal: false }, workspace)).toBe(true)
    expect(onlyTidies({ ...workspace, archived: true }, workspace)).toBe(true)
    expect(onlyTidies({ ...workspace, deletedAt: '2026-11-09T10:00:00Z' }, workspace)).toBe(true)
    expect(onlyTidies(workspace, workspace)).toBe(true)
  })

  it('stops any other change, also next to a tidy one', () => {
    expect(onlyTidies({ ...workspace, name: 'Home' }, workspace)).toBe(false)
    expect(onlyTidies({ ...workspace, name: 'Home', archived: true }, workspace)).toBe(false)
  })

  describe('a client, whose goals a save hands in as a fresh list', () => {
    const client = {
      id: 'c1',
      name: 'Acme',
      archived: false,
      goals: [
        { id: 'g1', clientId: 'c1', label: 'Month', minutes: 600 },
        { id: 'g2', clientId: 'c1', label: 'Week', minutes: 120 },
      ],
    }
    // as the edit page sends them: new objects, no clientId, any order
    const sameGoals = () => [
      { id: 'g2', label: 'Week', minutes: 120 },
      { id: 'g1', label: 'Month', minutes: 600 },
    ]

    it('lets archiving through when the goals are the same', () => {
      expect(onlyTidies({ ...client, goals: sameGoals(), archived: true }, client)).toBe(true)
    })

    it('stops a changed goal', () => {
      const changed = [{ id: 'g1', label: 'Month', minutes: 900 }, sameGoals()[0]]
      expect(onlyTidies({ ...client, goals: changed, archived: true }, client)).toBe(false)
      expect(onlyTidies({ ...client, goals: [sameGoals()[0]] }, client)).toBe(false)
    })
  })

  it('compares other lists and objects by value', () => {
    const row = { id: 'x', tagIds: ['a', 'b'], meta: { k: 1 }, archived: false }
    const copy = { ...row, tagIds: ['a', 'b'], meta: { k: 1 }, archived: true }
    expect(onlyTidies(copy, row)).toBe(true)
    expect(onlyTidies({ ...copy, tagIds: ['a'] }, row)).toBe(false)
    expect(onlyTidies({ ...copy, meta: { k: 2 } }, row)).toBe(false)
  })
})
