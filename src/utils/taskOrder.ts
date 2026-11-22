// How the task list is sorted and grouped: the user's choice, one for every
// list. Pure: the caller passes the last-worked map and today's day, so this
// stays testable and the page keeps the words.

import type { Task } from '@/domain/types'
import { dueState, localDay, type DueState } from '@/utils/dueDate'
import { subtreesOf, type RowLike, type Section } from '@/utils/taskSections'

/** The orders the task list offers. `own` is the hand-made, draggable one. */
export const TASK_SORTS = ['own', 'due', 'lastWorked', 'created', 'title'] as const
export type TaskSort = (typeof TASK_SORTS)[number]

/** The headings the open task list offers. `none` is one plain list. */
export const TASK_GROUPINGS = ['lastWorked', 'due', 'none'] as const
export type TaskGrouping = (typeof TASK_GROUPINGS)[number]

export const DEFAULT_TASK_SORT: TaskSort = 'own'
export const DEFAULT_TASK_GROUPING: TaskGrouping = 'lastWorked'

export const isTaskSort = (v: unknown): v is TaskSort =>
  typeof v === 'string' && (TASK_SORTS as readonly string[]).includes(v)
export const isTaskGrouping = (v: unknown): v is TaskGrouping =>
  typeof v === 'string' && (TASK_GROUPINGS as readonly string[]).includes(v)

type Compare = (a: Task, b: Task) => number

const byOwnOrder: Compare = (a, b) => a.sortOrder - b.sortOrder

/** Earliest first; a task without the value goes after every task with one. */
function ascendingMissingLast(x: string | null | undefined, y: string | null | undefined): number {
  if (x && y) return x < y ? -1 : x > y ? 1 : 0
  return x ? -1 : y ? 1 : 0
}

/** Latest first; a task without the value goes after every task with one. */
function descendingMissingLast(x: string | null | undefined, y: string | null | undefined): number {
  if (x && y) return x > y ? -1 : x < y ? 1 : 0
  return x ? -1 : y ? 1 : 0
}

/**
 * How two tasks compare under `sort`. Every order falls back to the own
 * order, so tasks that tie keep the place the user gave them.
 */
export function taskComparator(
  sort: TaskSort,
  lastWorked: ReadonlyMap<string, string>,
  locale: string,
): Compare {
  const then =
    (first: Compare): Compare =>
    (a, b) =>
      first(a, b) || byOwnOrder(a, b)
  switch (sort) {
    case 'due':
      return then((a, b) => ascendingMissingLast(a.dueDate, b.dueDate))
    case 'lastWorked':
      return then((a, b) => descendingMissingLast(lastWorked.get(a.id), lastWorked.get(b.id)))
    case 'created':
      return then((a, b) => descendingMissingLast(a.createdAt, b.createdAt))
    case 'title': {
      const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
      return then((a, b) => collator.compare(a.title, b.title))
    }
    case 'own':
      return byOwnOrder
  }
}

/** The due-date headings, soonest first, and the key for tasks without one. */
export const DUE_SECTIONS = ['overdue', 'today', 'tomorrow', 'thisWeek', 'later', 'noDate'] as const
export type DueSection = DueState | 'noDate'

/**
 * Open-task rows under due-date headings: Overdue, Today, Tomorrow, This
 * week, Later, No date. A subtree stays whole and sits under the soonest due
 * date of an open task in it; the rows keep the order they came in.
 */
export function dueSectionRows<R extends RowLike>(
  rows: R[],
  labelOf: (section: DueSection) => string,
  today: string = localDay(),
): Section<R>[] {
  const sections = new Map<DueSection, R[]>()
  for (const subtree of subtreesOf(rows)) {
    let soonest: string | null = null
    for (const { task } of subtree) {
      if (task.done || !task.dueDate) continue
      if (!soonest || task.dueDate < soonest) soonest = task.dueDate
    }
    const key: DueSection = soonest ? dueState(soonest, today) : 'noDate'
    sections.set(key, [...(sections.get(key) ?? []), ...subtree])
  }
  return DUE_SECTIONS.filter((key) => sections.has(key)).map((key) => ({
    key: `due-${key}`,
    label: labelOf(key),
    rows: sections.get(key)!,
  }))
}
