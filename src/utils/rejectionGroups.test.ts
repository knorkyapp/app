// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { Rejection } from '@/sync/rejections'
import { groupRejections } from './rejectionGroups'

function rejection(id: number, tableName: string, rowId: string): Rejection {
  return {
    id,
    tableName,
    rowId,
    op: 'PATCH',
    data: null,
    localRow: null,
    code: 0,
    reason: 'schema-update',
    rejectedAt: 't',
    dismissedAt: null,
  }
}

describe('groupRejections', () => {
  it('folds the changes of one row into its newest, in the order of the newest ones', () => {
    const groups = groupRejections([
      rejection(9, 'time_entries', 'e1'),
      rejection(8, 'tasks', 't1'),
      rejection(7, 'time_entries', 'e1'),
      rejection(6, 'time_entries', 'e2'),
      rejection(5, 'time_entries', 'e1'),
    ])

    expect(groups.map((g) => [g.newest.id, g.ids])).toEqual([
      [9, [9, 7, 5]],
      [8, [8]],
      [6, [6]],
    ])
  })

  it('keeps rows of different tables apart even with the same id', () => {
    const groups = groupRejections([rejection(2, 'tasks', 'x'), rejection(1, 'projects', 'x')])
    expect(groups).toHaveLength(2)
  })

  it('is empty for nothing', () => {
    expect(groupRejections([])).toEqual([])
  })
})
