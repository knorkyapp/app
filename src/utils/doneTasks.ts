// Pure helpers shared by the inline Done section and the Done page. No Vue
// imports: the caller passes the lastWorked map, so this stays testable.

import type { Task } from '@/domain/types'
import { monthsAgo } from './datetime'
import { clockNow } from '@/utils/clock'

/** How far back the inline Done section on the task list reaches. */
export const DONE_INLINE_MONTHS = 2

/**
 * The date a task counts as "done at": when it was last worked, falling back to
 * when it was last updated. Every sort, filter and displayed date uses this.
 */
export function doneDate(task: Task, lastWorked: Map<string, string>): string {
  return lastWorked.get(task.id) ?? task.updatedAt
}

/** True when `iso` is no older than `months` calendar months before `now`. */
export function isWithinMonths(
  iso: string,
  months: number,
  now: Date = new Date(clockNow()),
): boolean {
  return new Date(iso).getTime() >= monthsAgo(months, now).getTime()
}

/**
 * Done tasks, most recently done first. Ties break on id so the order is total
 * and stable — otherwise two tasks sharing a done date could swap between
 * renders, duplicating a row on one page and dropping it from the next.
 */
export function sortDoneTasks(tasks: Task[], lastWorked: Map<string, string>): Task[] {
  return [...tasks].sort((a, b) => {
    const da = doneDate(a, lastWorked)
    const db = doneDate(b, lastWorked)
    if (da !== db) return da < db ? 1 : -1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

export interface Page<T> {
  items: T[]
  /** 1-based, clamped into [1, pageCount]. */
  page: number
  /** At least 1, even when there is nothing to show. */
  pageCount: number
  total: number
}

export function paginate<T>(items: T[], page: number, size: number): Page<T> {
  const total = items.length
  const pageCount = Math.max(1, Math.ceil(total / size))
  // `|| 1` catches NaN from a junk query param
  const clamped = Math.min(Math.max(Math.trunc(page) || 1, 1), pageCount)
  const start = (clamped - 1) * size
  return { items: items.slice(start, start + size), page: clamped, pageCount, total }
}
