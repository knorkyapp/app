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
  /** Tasks shown directly under it: more than 0 makes it a group head. */
  childCount: number
  trail: boolean[]
}

/**
 * The open list's tasks as render rows: depth first over the grouping tree,
 * siblings in the order `tasks` lists them. Open tasks are shown, and so is a
 * done task that still holds open tasks: it stays in its place, crossed out,
 * until the last of them is done (it is in the done list as well). Other done
 * tasks are left out. A task whose parent is not in `tasks` hangs at the top,
 * and so does one in a loop of parents (bad data). A folded head's subtree is
 * left out.
 *
 * Used by the tasks page (useTaskGroups) and the guest page (GuestTodos).
 */
export function treeRows<T extends TreeTask>(
  tasks: readonly T[],
  folded: ReadonlySet<string>,
): TreeRow<T>[] {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const parentOf = (task: T): T | undefined => (task.parentId ? byId.get(task.parentId) : undefined)

  /** Its parent, or null at the top: no parent, or a loop of parents above it. */
  const anchorOf = (task: T): string | null => {
    const seen = new Set<string>([task.id])
    for (let up = parentOf(task); up; up = parentOf(up)) {
      if (seen.has(up.id)) return null
      seen.add(up.id)
    }
    return parentOf(task)?.id ?? null
  }
  const anchors = new Map(tasks.map((t) => [t.id, anchorOf(t)]))

  // every open task, and every task above one: a done head holding open work
  const shown = new Set<string>()
  for (const task of tasks) {
    if (task.done) continue
    for (let id: string | null = task.id; id && !shown.has(id); id = anchors.get(id) ?? null) {
      shown.add(id)
    }
  }

  const children = new Map<string | null, T[]>()
  for (const task of tasks) {
    if (!shown.has(task.id)) continue
    const key = anchors.get(task.id) ?? null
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
