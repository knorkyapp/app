// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { Task } from '@/domain/types'
import { dueSectionRows, isTaskGrouping, isTaskSort, taskComparator } from './taskOrder'

function task(id: string, over: Partial<Task> = {}): Task {
  return {
    id,
    projectId: 'p1',
    parentId: null,
    title: id,
    estimateMinutes: null,
    billable: true,
    done: false,
    taskType: 'timed',
    dueDate: null,
    starred: false,
    myDay: null,
    notes: '',
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    deletedAt: null,
    ...over,
  }
}
const ids = (list: Task[]) => list.map((t) => t.id)
const sorted = (list: Task[], sort: Parameters<typeof taskComparator>[0], worked = new Map()) =>
  ids([...list].sort(taskComparator(sort, worked, 'en')))

describe('taskComparator', () => {
  it('own order follows sortOrder', () => {
    const list = [task('b', { sortOrder: 2 }), task('a', { sortOrder: 1 })]
    expect(sorted(list, 'own')).toEqual(['a', 'b'])
  })

  it('due date: soonest first, tasks without one below, ties in own order', () => {
    const list = [
      task('none', { sortOrder: 0 }),
      task('late', { dueDate: '2026-12-01', sortOrder: 1 }),
      task('soon2', { dueDate: '2026-11-25', sortOrder: 3 }),
      task('soon1', { dueDate: '2026-11-25', sortOrder: 2 }),
    ]
    expect(sorted(list, 'due')).toEqual(['soon1', 'soon2', 'late', 'none'])
  })

  it('last worked: most recent first, never worked below', () => {
    const list = [task('never'), task('old'), task('new')]
    const worked = new Map([
      ['old', '2026-11-01T09:00:00.000Z'],
      ['new', '2026-11-20T09:00:00.000Z'],
    ])
    expect(sorted(list, 'lastWorked', worked)).toEqual(['new', 'old', 'never'])
  })

  it('created: newest first', () => {
    const list = [
      task('first', { createdAt: '2026-01-01T00:00:00.000Z' }),
      task('last', { createdAt: '2026-03-01T00:00:00.000Z' }),
    ]
    expect(sorted(list, 'created')).toEqual(['last', 'first'])
  })

  it('title: A to Z, ignoring case, numbers by value', () => {
    const list = [
      task('x', { title: 'b' }),
      task('y', { title: 'Task 10' }),
      task('z', { title: 'task 9' }),
      task('w', { title: 'A' }),
    ]
    expect(sorted(list, 'title')).toEqual(['w', 'x', 'z', 'y'])
  })
})

describe('dueSectionRows', () => {
  const today = '2026-11-22'
  const row = (t: Task, depth = 0) => ({ task: t, depth })
  const label = (key: string) => key

  it('puts each task under its due heading, soonest heading first, no date last', () => {
    const rows = [
      row(task('none')),
      row(task('later', { dueDate: '2026-12-24' })),
      row(task('today', { dueDate: today })),
      row(task('late', { dueDate: '2026-11-01' })),
      row(task('tomorrow', { dueDate: '2026-11-23' })),
      row(task('week', { dueDate: '2026-11-26' })),
    ]
    const sections = dueSectionRows(rows, label, today)
    expect(sections.map((s) => s.label)).toEqual([
      'overdue',
      'today',
      'tomorrow',
      'thisWeek',
      'later',
      'noDate',
    ])
    expect(sections.map((s) => ids(s.rows.map((r) => r.task)))).toEqual([
      ['late'],
      ['today'],
      ['tomorrow'],
      ['week'],
      ['later'],
      ['none'],
    ])
  })

  it('keeps a subtree whole, under the soonest open due date in it', () => {
    const rows = [
      row(task('head')),
      row(task('child-done', { dueDate: '2026-11-01', done: true }), 1),
      row(task('child', { dueDate: today }), 1),
      row(task('other', { dueDate: '2026-12-24' })),
    ]
    const sections = dueSectionRows(rows, label, today)
    expect(sections.map((s) => [s.label, ids(s.rows.map((r) => r.task))])).toEqual([
      ['today', ['head', 'child-done', 'child']],
      ['later', ['other']],
    ])
  })
})

describe('guards', () => {
  it('know the stored choices and refuse others', () => {
    expect(isTaskSort('due')).toBe(true)
    expect(isTaskSort('random')).toBe(false)
    expect(isTaskSort(1)).toBe(false)
    expect(isTaskGrouping('none')).toBe(true)
    expect(isTaskGrouping('custom')).toBe(false)
  })
})
