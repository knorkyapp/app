import type { GuestTask } from './useGuestPage'

/** One open to-do as the guest's list draws it: its place in the tree. */
export interface GuestRow {
  task: GuestTask
  /** Nesting level: 0 at the top. */
  depth: number
  /** Open to-dos directly under it: more than 0 makes it a group head. */
  childCount: number
  /** One entry per level: does that level's line go on below this card? (TaskTreeLines) */
  trail: boolean[]
}

/**
 * The open to-dos as rows of a tree, as the app's task list draws them
 * (useTaskGroups' `treeRows`): depth first, siblings in the order the server
 * sent them. A done or missing to-do above one is passed over, so the to-do
 * hangs one level up instead of vanishing. A folded head's to-dos are left out.
 */
export function guestTree(tasks: GuestTask[], folded: ReadonlySet<string>): GuestRow[] {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  /** The nearest open to-do above `task`, or null at the top. */
  const anchorOf = (task: GuestTask): string | null => {
    const seen = new Set<string>()
    let up = task.parentId
    while (up && !seen.has(up)) {
      seen.add(up)
      const parent = byId.get(up)
      if (!parent) return null
      if (!parent.done) return up
      up = parent.parentId
    }
    return null
  }
  const children = new Map<string | null, GuestTask[]>()
  for (const task of tasks) {
    if (task.done) continue
    const key = anchorOf(task)
    children.set(key, [...(children.get(key) ?? []), task])
  }
  const rows: GuestRow[] = []
  const walk = (parent: string | null, depth: number, above: boolean[]): void => {
    const siblings = children.get(parent) ?? []
    siblings.forEach((task, i) => {
      // the top level hangs from nothing, so it has no line of its own
      const trail = depth === 0 ? [] : [...above, i < siblings.length - 1]
      rows.push({ task, depth, childCount: children.get(task.id)?.length ?? 0, trail })
      if (!folded.has(task.id)) walk(task.id, depth + 1, trail)
    })
  }
  walk(null, 0, [])
  return rows
}
