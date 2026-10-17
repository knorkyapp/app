import type { TaskLink } from '@/storage/Repository'

/**
 * The one rule both task searches share — the global palette and the in-page
 * filter over open tasks: a task is a hit when the query appears in its title
 * or in the identifier of an issue it is linked to ("ENG-214", "web#42") —
 * a task can have one in each tracker.
 * Case-insensitive, substring; an empty query matches everything.
 */
export function matchesTaskQuery(
  title: string,
  issues: readonly Pick<TaskLink, 'identifier'>[],
  query: string,
): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (title.toLowerCase().includes(q)) return true
  return issues.some((i) => i.identifier?.toLowerCase().includes(q) ?? false)
}
