// Pure helper for the task list: open-task rows under last-worked headings.
// No Vue imports — the caller passes the lastWorked map and the bucketing, so
// this stays testable and the page keeps ownership of the copy.

import type { Task } from '@/domain/types'

export interface RowLike {
  task: Task
  /** Nesting level inside a task group (0 = top level). */
  depth: number
}

export interface DateBucket {
  /** Stable grouping key. */
  key: string
  /** Heading text, already localized. */
  label: string
  /** Distance into the past (0 = most recent) for ordering sections. */
  order: number
}

export interface Section<R> {
  key: string
  label: string
  rows: R[]
}

/** Key of the leading section that holds subtrees nobody has worked on yet. */
export const NOT_STARTED_KEY = 'not-started'

/**
 * A subtree is a top-level row plus every indented row that follows it, up to
 * the next top-level row. Rows arrive depth-first, so that is a single pass.
 */
export function subtreesOf<R extends RowLike>(rows: R[]): R[][] {
  const out: R[][] = []
  for (const row of rows) {
    if (row.depth === 0 || out.length === 0) out.push([row])
    else out[out.length - 1].push(row)
  }
  return out
}

/**
 * Open-task rows grouped under last-worked date headings, most recent first.
 *
 * A subtree stays whole and sits under the most recent date anyone in it was
 * worked — splitting a group across headings would break what the indent
 * means. Inside a section the hand-made order is kept as it came. Subtrees
 * never worked at all collect in one section, `notStartedLabel`, put first:
 * new tasks are the ones still waiting to be picked up.
 */
export function sectionRows<R extends RowLike>(
  rows: R[],
  lastWorked: Map<string, string>,
  bucketOf: (iso: string) => DateBucket,
  notStartedLabel: string,
): Section<R>[] {
  const sections = new Map<string, Section<R> & { order: number }>()
  for (const subtree of subtreesOf(rows)) {
    let latest: string | null = null
    for (const { task } of subtree) {
      const iso = lastWorked.get(task.id)
      if (iso && (!latest || iso > latest)) latest = iso
    }
    const bucket: DateBucket = latest
      ? bucketOf(latest)
      : { key: NOT_STARTED_KEY, label: notStartedLabel, order: Number.NEGATIVE_INFINITY }
    const section = sections.get(bucket.key) ?? {
      key: bucket.key,
      label: bucket.label,
      order: bucket.order,
      rows: [],
    }
    section.rows.push(...subtree)
    sections.set(bucket.key, section)
  }
  return [...sections.values()]
    .sort((a, b) => a.order - b.order)
    .map(({ key, label, rows }) => ({ key, label, rows }))
}
