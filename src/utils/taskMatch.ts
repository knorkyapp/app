import type { TaskLink } from '@/storage/Repository'

/**
 * The one rule both task searches share — the global palette and the in-page
 * filter over open tasks: a task is a hit when the query appears in its title
 * or in the identifier of the issue it came from ("ENG-214", "web#42").
 * Case-insensitive, substring; an empty query matches everything.
 */
export function matchesTaskQuery(
  title: string,
  issue: Pick<TaskLink, 'identifier'> | null,
  query: string,
): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (title.toLowerCase().includes(q)) return true
  return issue !== null && issue.identifier.toLowerCase().includes(q)
}
