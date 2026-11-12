// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { Rejection } from '@/sync/rejections'
import { planRefusalsToRestore, restorePlanRefusals } from './restorePlanRefusals'

let nextId = 1
function rejection(over: Partial<Rejection>): Rejection {
  return {
    id: nextId++,
    tableName: 'tasks',
    rowId: 'r1',
    op: 'PUT',
    data: null,
    localRow: '{}',
    code: 402,
    reason: 'needs a paid plan',
    rejectedAt: '2026-11-09T10:00:00Z',
    dismissedAt: null,
    ...over,
  }
}

describe('planRefusalsToRestore', () => {
  it('takes plan refusals only, one per row, parents first', () => {
    const task = rejection({ tableName: 'tasks', rowId: 't1' })
    const olderTask = rejection({ tableName: 'tasks', rowId: 't1' })
    const client = rejection({ tableName: 'clients', rowId: 'c1' })
    const conflict = rejection({ tableName: 'projects', rowId: 'p1', code: 409 })
    const dismissed = rejection({ rowId: 't2', dismissedAt: '2026-11-09T11:00:00Z' })
    const noSnapshot = rejection({ rowId: 't3', localRow: null })
    const picked = planRefusalsToRestore([task, olderTask, client, conflict, dismissed, noSnapshot])
    expect(picked.map((r) => r.id)).toEqual([client.id, task.id])
  })
})

describe('restorePlanRefusals', () => {
  it('tries a row again once its parent is back', async () => {
    // a subtask listed before its parent task: same table, so no order helps
    const subtask = rejection({ tableName: 'tasks', rowId: 'sub' })
    const parent = rejection({ tableName: 'tasks', rowId: 'parent' })
    const tried: number[] = []
    const back = new Set<number>()
    const restored = await restorePlanRefusals([subtask, parent], async (id) => {
      tried.push(id)
      if (id === subtask.id && !back.has(parent.id)) throw new Error('PARENT_MISSING:tasks')
      back.add(id)
    })
    expect(restored).toBe(2)
    expect(tried).toEqual([subtask.id, parent.id, subtask.id])
  })

  it('gives up on a row that cannot come back, and keeps going with the others', async () => {
    const a = rejection({ rowId: 'a' })
    const b = rejection({ rowId: 'b' })
    const restored = await restorePlanRefusals([a, b], async (id) => {
      if (id === a.id) throw new Error('PARENT_MISSING:projects')
    })
    expect(restored).toBe(1)
  })

  it('reports a failure other than a missing parent, and does not retry it', async () => {
    const a = rejection({ rowId: 'a' })
    const b = rejection({ rowId: 'b' })
    const failed = vi.fn()
    const restore = vi.fn(async (id: number) => {
      if (id === a.id) throw new Error('disk full')
    })
    expect(await restorePlanRefusals([a, b], restore, failed)).toBe(1)
    expect(failed).toHaveBeenCalledOnce()
    expect(failed.mock.calls[0][0]).toBe(a)
    expect(restore).toHaveBeenCalledTimes(2)
  })
})
