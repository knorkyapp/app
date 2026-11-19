/** What the tree needs to know of a task: who it is and where it hangs. */
export interface TreeTask {
  id: string
  parentId: string | null
  done: boolean
}

/**
 * One open task as a render row: where it sits in the grouping tree.
 * `trail` draws the row's tree lines, one entry per level of its depth: does
 * that level's line go on below this row? The last entry is the row's own
 * level (├ when a sibling follows, └ when not); the ones before it are the
 * ancestors' lines passing by (│ or nothing).
 */
export interface TreeRow<T> {
  task: T
  /** Nesting level: 0 at the top. */
  depth: number
  /** Open tasks directly under it: more than 0 makes it a group head. */
  childCount: number
  trail: boolean[]
}

/**
 * Open tasks as render rows: depth first over the grouping tree, siblings in
 * the order `open` lists them. Grouping is by `parentId`, but a done or
 * missing ancestor is passed over: its children hang one level up instead of
 * vanishing with it. A folded head's subtree is left out.
 *
 * `all` is every task the parents are looked up in, done ones included. Used
 * by the tasks page (useTaskGroups) and the guest page (GuestTodos).
 */
export function treeRows<T extends TreeTask>(
  open: readonly T[],
  all: readonly T[],
  folded: ReadonlySet<string>,
): TreeRow<T>[] {
  const byId = new Map(all.map((t) => [t.id, t]))
  /** The nearest open ancestor, or null at the top. */
  const anchorOf = (task: T): string | null => {
    // a loop of parents (bad data) ends at the top instead of running forever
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
  const children = new Map<string | null, T[]>()
  for (const task of open) {
    const key = anchorOf(task)
    children.set(key, [...(children.get(key) ?? []), task])
  }
  const rows: TreeRow<T>[] = []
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
