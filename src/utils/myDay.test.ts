// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Task } from '@/domain/types'
import { dueGroups, importantTasks, myDayTasks, suggestions } from './myDay'

const TODAY = '2026-11-24'

function task(id: string, over: Partial<Task> = {}): Task {
  return {
    id,
    projectId: 'p1',
    parentId: null,
    title: id,
    estimateMinutes: null,
    billable: true,
    done: false,
    taskType: 'todo',
    dueDate: null,
    starred: false,
    myDay: null,
    notes: '',
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: 't',
    updatedAt: 't',
    deletedAt: null,
    ...over,
  }
}

const ids = (list: { id: string }[]) => list.map((t) => t.id)

describe('myDayTasks', () => {
  it("lists today's picks, open ones before the ones ticked off", () => {
    const list = [
      task('b', { myDay: TODAY, done: true }),
      task('c', { myDay: TODAY }),
      task('a', { myDay: '2026-11-23' }),
      task('d'),
    ]
    expect(ids(myDayTasks(list, TODAY))).toEqual(['c', 'b'])
  })

  it("drops yesterday's picks at midnight without anything clearing them", () => {
    const list = [task('a', { myDay: TODAY })]
    expect(myDayTasks(list, '2026-11-25')).toEqual([])
  })
})

describe('suggestions', () => {
  it('offers earlier picks, then overdue, then due today, each once', () => {
    const list = [
      task('due', { dueDate: TODAY }),
      task('late', { dueDate: '2026-11-20' }),
      task('left', { myDay: '2026-11-23', dueDate: '2026-11-01' }),
      task('later', { dueDate: '2026-11-25' }),
      task('picked', { myDay: TODAY, dueDate: TODAY }),
      task('done', { myDay: '2026-11-23', done: true }),
      task('plain'),
    ]
    expect(suggestions(list, TODAY).map((s) => [s.task.id, s.reason])).toEqual([
      ['left', 'earlier'],
      ['late', 'overdue'],
      ['due', 'dueToday'],
    ])
  })

  it('does not suggest a task planned for a later day', () => {
    expect(suggestions([task('a', { myDay: '2026-11-25' })], TODAY)).toEqual([])
  })
})

describe('importantTasks', () => {
  it('lists open starred tasks, dated ones first by day', () => {
    const list = [
      task('undated', { starred: true }),
      task('soon', { starred: true, dueDate: '2026-11-25' }),
      task('sooner', { starred: true, dueDate: '2026-11-24' }),
      task('done', { starred: true, done: true }),
      task('plain', { dueDate: TODAY }),
    ]
    expect(ids(importantTasks(list))).toEqual(['sooner', 'soon', 'undated'])
  })
})

describe('dueGroups', () => {
  it('groups open dated tasks from overdue to later, earliest first', () => {
    const list = [
      task('next-month', { dueDate: '2026-12-24' }),
      task('tomorrow', { dueDate: '2026-11-25' }),
      task('late-2', { dueDate: '2026-11-22' }),
      task('late-1', { dueDate: '2026-11-20' }),
      task('today', { dueDate: TODAY }),
      task('friday', { dueDate: '2026-11-27' }),
      task('done', { dueDate: TODAY, done: true }),
      task('undated'),
    ]
    expect(dueGroups(list, TODAY).map((g) => [g.state, ids(g.tasks)])).toEqual([
      ['overdue', ['late-1', 'late-2']],
      ['today', ['today']],
      ['tomorrow', ['tomorrow']],
      ['thisWeek', ['friday']],
      ['later', ['next-month']],
    ])
  })
})
