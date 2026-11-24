// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { Task } from '@/domain/types'
import { NOT_STARTED_KEY, sectionRows, type DateBucket } from './taskSections'

function task(id: string): Task {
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
  }
}
const row = (id: string, depth = 0) => ({ task: task(id), depth })

// day-keyed buckets, so the test reads as dates rather than as a real calendar
const bucketOf = (iso: string): DateBucket => {
  const day = iso.slice(0, 10)
  return { key: day, label: day, order: -Date.parse(day) }
}

describe('sectionRows', () => {
  it('groups rows by last-worked day, most recent first, keeping the hand order inside', () => {
    const rows = [row('a'), row('b'), row('c'), row('d')]
    const worked = new Map([
      ['a', '2026-07-01T09:00:00.000Z'],
      ['b', '2026-07-03T09:00:00.000Z'],
      ['c', '2026-07-01T15:00:00.000Z'],
      ['d', '2026-07-03T08:00:00.000Z'],
    ])

    const sections = sectionRows(rows, worked, bucketOf, 'Not started')
    expect(sections.map((s) => s.key)).toEqual(['2026-07-03', '2026-07-01'])
    expect(sections[0].rows.map((r) => r.task.id)).toEqual(['b', 'd'])
    expect(sections[1].rows.map((r) => r.task.id)).toEqual(['a', 'c'])
  })

  it('keeps a group whole under the most recent date of anyone in it', () => {
    // "head" was never worked; its child was worked yesterday, so the whole
    // subtree — head first, child indented — lands under that day
    const rows = [row('head'), row('child', 1), row('loner')]
    const worked = new Map([
      ['child', '2026-07-02T09:00:00.000Z'],
      ['loner', '2026-07-03T09:00:00.000Z'],
    ])

    const sections = sectionRows(rows, worked, bucketOf, 'Not started')
    expect(sections.map((s) => s.key)).toEqual(['2026-07-03', '2026-07-02'])
    expect(sections[1].rows.map((r) => r.task.id)).toEqual(['head', 'child'])
  })

  it('collects subtrees never worked into a leading section', () => {
    const rows = [row('new'), row('old')]
    const worked = new Map([['old', '2026-07-01T09:00:00.000Z']])

    const sections = sectionRows(rows, worked, bucketOf, 'Not started')
    expect(sections.map((s) => s.key)).toEqual([NOT_STARTED_KEY, '2026-07-01'])
    expect(sections[0].label).toBe('Not started')
    expect(sections[0].rows.map((r) => r.task.id)).toEqual(['new'])
  })

  it('yields one section when nothing was worked, and none for no rows', () => {
    expect(sectionRows([row('a')], new Map(), bucketOf, 'Not started')).toHaveLength(1)
    expect(sectionRows([], new Map(), bucketOf, 'Not started')).toEqual([])
  })
})
