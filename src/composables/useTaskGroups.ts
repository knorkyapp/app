import { computed, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTasksStore } from '@/stores/tasks'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useSettingsStore } from '@/stores/settings'
import { useViewStore } from '@/stores/view'
import { matchesTaskQuery } from '@/utils/taskMatch'
import { relativeBucket, coarseBucket } from '@/utils/datetime'
import { DONE_INLINE_MONTHS, isWithinMonths, doneDate } from '@/utils/doneTasks'
import { sectionRows, type DateBucket, type Section } from '@/utils/taskSections'
import type { Project, Task } from '@/domain/types'
import { clockNow } from '@/utils/clock'

/** One open task as a render row: where it sits in the grouping tree. */
/**
 * `trail` draws the row's tree lines, one entry per level of its depth: does
 * that level's line go on below this row? The last entry is the row's own
 * level (├ when a sibling follows, └ when not); the ones before it are the
 * ancestors' lines passing by (│ or nothing).
 */
export type TaskRow = { task: Task; depth: number; childCount: number; trail: boolean[] }

/** Done tasks under one date heading. */
export type DoneBucket = { key: string; label: string; tasks: Task[] }

/** One project's block on the tasks page. */
export interface TaskGroup {
  project: Project
  rows: TaskRow[]
  sections: Section<TaskRow>[]
  /** every done task, so the summary count reports them all */
  done: Task[]
  /** the done tasks within DONE_INLINE_MONTHS, under date headings */
  doneBuckets: DoneBucket[]
  /** how many done tasks are older than those */
  olderDone: number
}

/**
 * The tasks page's list: each visible project's open tasks as a tree under
 * last-worked headings, narrowed by the in-page filter, and its done tasks
 * under date headings.
 */
export function useTaskGroups(projects: Ref<Project[]>, filterQuery: Ref<string>) {
  const tasks = useTasksStore()
  const taskLinks = useTaskLinksStore()
  const settings = useSettingsStore()
  const view = useViewStore()
  const { t } = useI18n()

  const filtering = computed(() => filterQuery.value.trim() !== '')

  // title or linked-issue identifier, the same rule the palette uses
  function matchesFilter(task: Task): boolean {
    return matchesTaskQuery(task.title, taskLinks.linksFor(task.id), filterQuery.value)
  }

  // The date heading a moment falls under. Either coarse (four broad ranges) or
  // granular (relative dates), per the setting — one choice for the open list and
  // the Done section alike, so both read the same way.
  function bucketOf(iso: string, now = new Date(clockNow())): DateBucket {
    if (!settings.coarseDoneGrouping) return relativeBucket(iso, settings.locale, now)
    const c = coarseBucket(iso, now)
    return { key: c.key, label: t(c.labelKey), order: c.order }
  }

  // Split done tasks into date groups (most recent first), keyed by when the
  // task was last worked (falling back to when it was updated).
  function doneBuckets(list: Task[], now: Date): DoneBucket[] {
    const groups = new Map<string, { label: string; order: number; tasks: Task[] }>()
    for (const task of list) {
      const b = bucketOf(doneDate(task, tasks.lastWorked), now)
      const g = groups.get(b.key) ?? { label: b.label, order: b.order, tasks: [] }
      g.tasks.push(task)
      groups.set(b.key, g)
    }
    return [...groups.entries()]
      .sort((a, b) => a[1].order - b[1].order)
      .map(([key, g]) => ({ key, label: g.label, tasks: g.tasks }))
  }

  /**
   * Open tasks of a project as render rows: depth-first over the grouping tree,
   * siblings sorted by sortOrder. Grouping is by `parentId`, but a done or
   * missing ancestor is "transparent" — its children surface one level up instead
   * of vanishing with it.
   */
  function treeRows(active: Task[], all: Task[]): TaskRow[] {
    if (filtering.value) {
      // A filter result speaks for itself: matches render flat so nothing hides
      // inside a subtree and the indent never implies structure the filter broke.
      return active
        .filter(matchesFilter)
        .map((task) => ({ task, depth: 0, childCount: 0, trail: [] }))
    }
    const byId = new Map(all.map((t) => [t.id, t]))
    /** nearest live open ancestor, or null for top level */
    const anchorOf = (t: Task): string | null => {
      let p = t.parentId
      while (p) {
        const parent = byId.get(p)
        if (!parent || !parent.done) return p
        p = parent.parentId
      }
      return null
    }
    const children = new Map<string | null, Task[]>()
    for (const t of active) {
      const key = anchorOf(t)
      const list = children.get(key) ?? []
      list.push(t)
      children.set(key, list)
    }
    for (const list of children.values()) list.sort((a, b) => a.sortOrder - b.sortOrder)
    const rows: TaskRow[] = []
    const walk = (parentId: string | null, depth: number, above: boolean[]) => {
      const siblings = children.get(parentId) ?? []
      siblings.forEach((t, i) => {
        // the top level hangs from nothing, so it has no line of its own
        const trail = depth === 0 ? [] : [...above, i < siblings.length - 1]
        rows.push({ task: t, depth, childCount: children.get(t.id)?.length ?? 0, trail })
        // a folded head hides its whole subtree until re-expanded
        if (!view.collapsedGroups.has(t.id)) walk(t.id, depth + 1, trail)
      })
    }
    walk(null, 0, [])
    return rows
  }

  function groupOf(p: Project, now: Date): TaskGroup {
    const list = [...tasks.lookup.values()].filter((t) => t.projectId === p.id)
    const done = list.filter((t) => t.done).sort((a, b) => a.sortOrder - b.sortOrder)
    // the filter reaches the open tasks only — done ones stay as they are,
    // and the section holding them is hidden while a filter is running
    const rows = treeRows(
      list.filter((t) => !t.done),
      list,
    )
    // only the rendered Done list is capped at DONE_INLINE_MONTHS
    const recent = done.filter((t) =>
      isWithinMonths(doneDate(t, tasks.lastWorked), DONE_INLINE_MONTHS, now),
    )
    return {
      project: p,
      rows,
      // The open list under last-worked headings, like the Done section
      // below it. The hand-made order survives inside each heading; a
      // subtree never splits across two. See sectionRows.
      sections: sectionRows(rows, tasks.lastWorked, bucketOf, t('tasks.notStarted')),
      done,
      doneBuckets: doneBuckets(recent, now),
      olderDone: done.length - recent.length,
    }
  }

  const groups = computed(() => {
    const now = new Date(clockNow())
    return (
      projects.value
        .map((p) => groupOf(p, now))
        // a project with no hit is noise in a filtered view — but with no filter on,
        // an empty project still has to show, so it can offer its "add a task" row
        .filter((g) => !filtering.value || g.rows.length > 0)
    )
  })

  return { filtering, groups }
}
