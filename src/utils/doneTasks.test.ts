// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { Task } from '@/domain/types'
import { DONE_INLINE_MONTHS, doneDate, isWithinMonths, paginate, sortDoneTasks } from './doneTasks'

function task(id: string, updatedAt: string): Task {
  return {
    id,
    projectId: 'p1',
    parentId: null,
    title: id,
    estimateMinutes: null,
    billable: true,
    done: true,
    taskType: 'timed',
    dueDate: null,
    starred: false,
    myDay: null,
    notes: '',
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: updatedAt,
    updatedAt,
    deletedAt: null,
  }
}

const NOW = new Date(2026, 7, 4) // 4 Aug 2026
const iso = (y: number, m: number, d: number) => new Date(y, m, d).toISOString()

describe('DONE_INLINE_MONTHS', () => {
  it('is two months', () => {
    expect(DONE_INLINE_MONTHS).toBe(2)
  })
})

describe('doneDate', () => {
  it('prefers lastWorked', () => {
    const t = task('a', iso(2026, 0, 1))
    expect(doneDate(t, new Map([['a', iso(2026, 6, 1)]]))).toBe(iso(2026, 6, 1))
  })

  it('falls back to updatedAt when the task was never worked', () => {
    const t = task('a', iso(2026, 0, 1))
    expect(doneDate(t, new Map())).toBe(iso(2026, 0, 1))
  })
})

describe('isWithinMonths', () => {
  it('includes a date exactly n months old', () => {
    expect(isWithinMonths(iso(2026, 5, 4), 2, NOW)).toBe(true) // 4 Jun 2026
  })

  it('excludes a date one day older than the boundary', () => {
    expect(isWithinMonths(iso(2026, 5, 3), 2, NOW)).toBe(false) // 3 Jun 2026
  })

  it('includes a date one day newer than the boundary', () => {
    expect(isWithinMonths(iso(2026, 5, 5), 2, NOW)).toBe(true) // 5 Jun 2026
  })

  it('includes today', () => {
    expect(isWithinMonths(iso(2026, 7, 4), 2, NOW)).toBe(true)
  })
})

describe('sortDoneTasks', () => {
  it('orders most recently done first', () => {
    const list = [task('old', iso(2026, 0, 1)), task('new', iso(2026, 6, 1))]
    expect(sortDoneTasks(list, new Map()).map((x) => x.id)).toEqual(['new', 'old'])
  })

  it('uses lastWorked over updatedAt when ordering', () => {
    // 'b' was updated later but worked earlier — lastWorked wins
    const list = [task('a', iso(2026, 0, 1)), task('b', iso(2026, 6, 1))]
    const lw = new Map([
      ['a', iso(2026, 7, 1)],
      ['b', iso(2026, 1, 1)],
    ])
    expect(sortDoneTasks(list, lw).map((x) => x.id)).toEqual(['a', 'b'])
  })

  it('breaks ties on id so equal dates give a stable total order', () => {
    const same = iso(2026, 6, 1)
    const forward = [task('b', same), task('a', same), task('c', same)]
    const reversed = [task('c', same), task('a', same), task('b', same)]
    expect(sortDoneTasks(forward, new Map()).map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(sortDoneTasks(reversed, new Map()).map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })

  it('does not mutate the input array', () => {
    const list = [task('old', iso(2026, 0, 1)), task('new', iso(2026, 6, 1))]
    sortDoneTasks(list, new Map())
    expect(list.map((x) => x.id)).toEqual(['old', 'new'])
  })
})

describe('paginate', () => {
  const items = Array.from({ length: 60 }, (_, i) => i)

  it('returns a full first page', () => {
    const p = paginate(items, 1, 50)
    expect(p.items).toHaveLength(50)
    expect(p.items[0]).toBe(0)
    expect([p.page, p.pageCount, p.total]).toEqual([1, 2, 60])
  })

  it('returns the partial last page', () => {
    const p = paginate(items, 2, 50)
    expect(p.items).toHaveLength(10)
    expect(p.items[0]).toBe(50)
  })

  it('clamps a page past the end', () => {
    expect(paginate(items, 99, 50).page).toBe(2)
  })

  it('clamps a page below one', () => {
    expect(paginate(items, 0, 50).page).toBe(1)
    expect(paginate(items, -5, 50).page).toBe(1)
  })

  it('treats a non-numeric page as the first page', () => {
    expect(paginate(items, Number.NaN, 50).page).toBe(1)
  })

  it('reports one page for an empty list', () => {
    const p = paginate([], 1, 50)
    expect(p.items).toEqual([])
    expect([p.page, p.pageCount, p.total]).toEqual([1, 1, 0])
  })
})
