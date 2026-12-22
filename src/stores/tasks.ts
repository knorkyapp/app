import { defineStore } from 'pinia'
import { usePlanStore } from '@/stores/plan'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { Repository } from '@/storage/Repository'
import type { DateRange, Task, TaskEdit, NewTask } from '@/domain/types'
import { clockNow } from '@/utils/clock'
import { localDateKey } from '@/utils/contributions'
import { dayRange } from '@/utils/dayReview'
import { playSoundEffect } from '@/sound/soundEffects'
import { telemetry } from '@/telemetry/telemetry'

/**
 * Groups are ONE level deep: a top-level task plus its direct children. The
 * `parentId` column and every consumer stay tree-capable, but layout writes
 * funnel through `clampToGroupRoot`, which re-points a parent that is itself
 * a child at that child's root — no chain can be persisted. Lifting the
 * single-level rule later means removing those call sites.
 */
function groupRootOf(tasks: Map<string, Task>, id: string): string {
  const seen = new Set<string>()
  let t = tasks.get(id)
  while (t?.parentId && tasks.has(t.parentId) && !seen.has(t.id)) {
    seen.add(t.id)
    t = tasks.get(t.parentId)
  }
  return t?.id ?? id
}

/** The local day it is now, as the range its entries start in. */
const today = (): DateRange => dayRange(localDateKey(new Date(clockNow())))

/** Whether an entry that started at `iso` counts toward today, in local time. */
function startedToday(iso: string): boolean {
  const { from, to } = today()
  const started = new Date(iso).toISOString()
  return started >= from && started < to
}

/**
 * How far back `countedEntryIds` reaches. Only an entry that has just stopped
 * can still be in the running list, or on its way to `recordFinished`; two
 * days also cover another device whose clock is off.
 */
const HOUR_MS = 60 * 60 * 1000
const COUNTED_WINDOW_MS = 48 * HOUR_MS
/** Its start, on the full hour: asked for twice at once, it is one read (`shareReads`). */
const countedSince = () =>
  new Date(Math.floor(clockNow() / HOUR_MS) * HOUR_MS - COUNTED_WINDOW_MS).toISOString()

/** The parent a row may sit under: null stays null, a child resolves to its root. */
function clampToGroupRoot(tasks: Map<string, Task>, parentId: string | null): string | null {
  return parentId ? groupRootOf(tasks, parentId) : null
}

/** The order `listTasks` answers in, for rows put in beside it. */
function byPlace(a: Task, b: Task): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
  return a.id < b.id ? -1 : 1
}

export const useTasksStore = defineStore('tasks', () => {
  const lookup = ref<Map<string, Task>>(new Map())
  /** Set once `lookup` has been read: before that, a task missing from it says nothing. */
  const allLoaded = ref(false)
  const totals = ref<Map<string, number>>(new Map()) // taskId -> total tracked seconds (finished entries)
  const todayTotals = ref<Map<string, number>>(new Map()) // taskId -> tracked seconds today (finished)
  const lastWorked = ref<Map<string, string>>(new Map()) // taskId -> ISO start of most recent session
  // ids of the finished entries of late that `totals` holds: a stop already counted by
  // recordFinished is not counted again, and a running clock knows to stop adding
  const countedEntryIds = ref<Set<string>>(new Set())
  const error = ref<string | null>(null)

  // How many times rows written here went into `lookup`: a full read begun before
  // one of them may lack it, and then reads again.
  let written = 0
  /** Whether a full read has succeeded: `lookup` holds every task. */
  let complete = false
  // Full reads can end out of order: an older one never replaces a newer one's rows.
  let lastBegun = 0
  let lastShown = 0

  /** Load every task (done ones too) into `lookup`, by id. */
  async function loadAll() {
    const mine = ++lastBegun
    try {
      const repo = await getRepository()
      let all: Task[]
      let before: number
      do {
        before = written
        all = await repo.listTasks({ includeDone: true })
      } while (before !== written)
      if (mine < lastShown) return
      lastShown = mine
      lookup.value = new Map(all.map((t) => [t.id, t]))
      complete = true
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      allLoaded.value = true
    }
  }

  /**
   * Puts tasks as storage has just written them into `lookup`, and takes a
   * deleted one out: an edit costs its own rows, not a read of every task.
   */
  async function show(saved: readonly Task[], removedId?: string) {
    written++
    // nothing to put them into yet
    if (!complete) return loadAll()
    const next = new Map(lookup.value)
    for (const task of saved) next.set(task.id, task)
    if (removedId !== undefined) next.delete(removedId)
    lookup.value = new Map([...next].sort(([, a], [, b]) => byPlace(a, b)))
  }

  /** Sum finished entry durations (seconds) per task across all time, into `totals`. */
  async function loadTotals() {
    try {
      const repo = await getRepository()
      const sums = await repo.taskTimeTotals(today(), countedSince())
      totals.value = new Map(sums.map((s) => [s.taskId, s.finishedSeconds]))
      todayTotals.value = new Map(
        sums.filter((s) => s.todaySeconds > 0).map((s) => [s.taskId, s.todaySeconds]),
      )
      lastWorked.value = new Map(sums.map((s) => [s.taskId, s.lastStarted]))
      countedEntryIds.value = new Set(sums.flatMap((s) => s.recentIds))
    } catch (e) {
      error.value = (e as Error).message
    }
  }

  /**
   * Count an entry the timer has just stopped, in the same tick it leaves the
   * running list. Without it the totals lose its live share until the next
   * loadTotals, and every clock built on them drops back to where it stood
   * when the timer started. The next loadTotals replaces this with storage's
   * own figure.
   */
  function recordFinished(
    entry: { id: string; taskId: string; startTime: string },
    durationMs: number,
  ) {
    if (countedEntryIds.value.has(entry.id)) return
    const secs = Math.round(durationMs / 1000)
    const add = (map: Map<string, number>) =>
      new Map(map).set(entry.taskId, (map.get(entry.taskId) ?? 0) + secs)
    totals.value = add(totals.value)
    if (startedToday(entry.startTime)) todayTotals.value = add(todayTotals.value)
    countedEntryIds.value = new Set(countedEntryIds.value).add(entry.id)
  }

  /** An edit to the description (`notes`) names the text as it was read in `baseline`. */
  async function update(next: TaskEdit, baseline: TaskEdit) {
    usePlanStore().guardTask(next.id)
    usePlanStore().guardProject(next.projectId)
    error.value = null
    try {
      const repo = await getRepository()
      // groups are one level deep: a parent that is itself somebody's child is
      // re-pointed at that child's root rather than forming a chain
      const saved = await repo.updateTask(
        { ...next, parentId: clampToGroupRoot(lookup.value, next.parentId) },
        baseline, // what the caller loaded - never `next`, or nothing is written
      )
      await show([saved])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /** Persist a new task ordering: assigns sortOrder = position for each id. */
  async function reorder(orderedIds: string[]) {
    const dirty: Array<[Task, Task]> = []
    for (let i = 0; i < orderedIds.length; i++) {
      const t = lookup.value.get(orderedIds[i])
      // `t` came straight out of `lookup`, so it is a genuine loaded row: this
      // is the one shape where passing the source object as the baseline is
      // correct rather than vacuous.
      if (t && t.sortOrder !== i) dirty.push([{ ...t, sortOrder: i }, t])
    }
    // only the rows that change: one left where it was writes nothing
    for (const [t] of dirty) usePlanStore().guardTask(t.id)
    error.value = null
    try {
      const repo = await getRepository()
      // same batching as saveLayout — one IPC round trip, one transaction
      if (dirty.length) await show(await repo.updateTasks(dirty))
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /**
   * Siblings sharing a parent (null = top level) within one project, ordered
   * by sortOrder. Every project has a top level of its own.
   */
  function siblingsOf(parentId: string | null, projectId: string): Task[] {
    return [...lookup.value.values()]
      .filter((t) => t.parentId === parentId && t.projectId === projectId)
      .sort((a, b) => a.sortOrder - b.sortOrder)
  }

  /** Write only the rows whose grouping/order actually differ from what is loaded. */
  async function saveLayout(
    repo: Repository,
    wanted: { id: string; parentId: string | null; sortOrder: number }[],
  ) {
    const dirty: Array<[Task, Task]> = []
    for (const w of wanted) {
      const cur = lookup.value.get(w.id)
      if (!cur) continue
      const parentId = clampToGroupRoot(lookup.value, w.parentId)
      if (cur.parentId !== parentId || cur.sortOrder !== w.sortOrder)
        dirty.push([{ ...cur, parentId, sortOrder: w.sortOrder }, cur])
    }
    // one round trip for the whole layout: a drag rewrites many rows, and
    // per-row IPC + autocommit fsyncs are what made ungroup/reorder crawl
    if (dirty.length) await show(await repo.updateTasks(dirty))
  }

  /**
   * Drag & drop within a project's task list. Groups are ONE level deep: a
   * top-level task plus its direct children. `group` adds the dragged task to
   * the target's group — the target resolves to its root, so dropping onto a
   * child joins that child's group; `before`/`after` make it a sibling of the
   * target, which is plain reordering, moving between groups, and leaving a
   * group in one operation. A dragged group head dissolves into the destination
   * group (its children become siblings there) instead of nesting deeper.
   */
  async function move(dragId: string, targetId: string, zone: 'before' | 'after' | 'group') {
    usePlanStore().guardTask(dragId)
    const drag = lookup.value.get(dragId)
    const target = lookup.value.get(targetId)
    if (!drag || !target || drag.id === target.id) return
    if (drag.projectId !== target.projectId) return // groups never cross projects

    // the group a card belongs to is rooted at its top-level ancestor — a full
    // walk, so a pre-existing deeper chain collapses onto its root here instead
    // of gaining another level (dangling ids count as their own root)

    let parentId: string | null
    let siblings: Task[]
    if (zone === 'group') {
      parentId = groupRootOf(lookup.value, targetId)
      if (parentId === dragId) return // already in the target's group
      siblings = siblingsOf(parentId, drag.projectId).filter((t) => t.id !== dragId)
      siblings.push(drag) // a new child joins at the end of the group
    } else {
      parentId = target.parentId
      siblings = siblingsOf(parentId, drag.projectId).filter((t) => t.id !== dragId)
      const at = Math.max(
        siblings.findIndex((t) => t.id === targetId),
        0,
      )
      siblings.splice(at + (zone === 'after' ? 1 : 0), 0, drag)
    }
    // a dragged group head keeps its children with it; landing inside another
    // group flattens them into siblings there, keeping the one-level invariant
    const brought = parentId === null ? [] : siblingsOf(dragId, drag.projectId)
    if (brought.length) siblings.splice(siblings.indexOf(drag) + 1, 0, ...brought)

    error.value = null
    try {
      const repo = await getRepository()
      const movedLists = drag.parentId !== parentId
      const wanted = siblings.map((t, i) => ({ id: t.id, parentId, sortOrder: i }))
      // leaving one sibling list closes the gap it left behind
      const oldList = movedLists
        ? siblingsOf(drag.parentId, drag.projectId)
            .filter((t) => t.id !== dragId)
            .map((t, i) => ({ id: t.id, parentId: drag.parentId, sortOrder: i }))
        : []
      await saveLayout(repo, [...oldList, ...wanted])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /** Pull a task out of its group; it lands on top of the top-level list. */
  async function ungroup(id: string) {
    usePlanStore().guardTask(id)
    const t = lookup.value.get(id)
    if (!t?.parentId) return
    error.value = null
    try {
      const repo = await getRepository()
      const wanted = [
        ...siblingsOf(t.parentId, t.projectId)
          .filter((x) => x.id !== id)
          .map((s, i) => ({ id: s.id, parentId: s.parentId, sortOrder: i })),
        { id, parentId: null as string | null, sortOrder: 0 },
        ...siblingsOf(null, t.projectId).map((s, i) => ({
          id: s.id,
          parentId: s.parentId,
          sortOrder: i + 1,
        })),
      ]
      await saveLayout(repo, wanted)
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function create(input: NewTask): Promise<Task> {
    usePlanStore().guardCreate('task', { projectId: input.projectId })
    error.value = null
    try {
      const repo = await getRepository()
      const task = await repo.createTask(input)
      playSoundEffect('add')
      telemetry.track('task_created')
      await show([task])
      return task
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /**
   * Deletes a task for good (Repository.deleteTask). `deleted` runs between
   * the delete and the list losing it: that unmounts every screen showing the
   * task, and a component that is gone can no longer tell its host.
   */
  async function remove(id: string, deleted?: () => void) {
    error.value = null
    try {
      const repo = await getRepository()
      const moved = await repo.deleteTask(id)
      deleted?.()
      await show(moved, id)
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function toggleDone(id: string, done: boolean) {
    usePlanStore().guardTask(id)
    error.value = null
    try {
      const repo = await getRepository()
      const saved = await repo.setTaskDone(id, done)
      if (done) playSoundEffect('done')
      await show([saved])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  return {
    lookup,
    allLoaded,
    totals,
    todayTotals,
    lastWorked,
    countedEntryIds,
    error,
    loadAll,
    show,
    loadTotals,
    recordFinished,
    create,
    update,
    reorder,
    move,
    ungroup,
    siblingsOf,
    toggleDone,
    remove,
  }
})
