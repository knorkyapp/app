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
})
