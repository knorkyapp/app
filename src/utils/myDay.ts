// The lists of the My Day page: today's picks, what to suggest for today,
// the starred tasks and the dated ones. Pure: the page hands in the tasks of
// the current workspace and today's local day (YYYY-MM-DD).
import type { Task } from '@/domain/types'
import { daysUntil, dueState, type DueState } from '@/utils/dueDate'

/** Why a task is offered for today: picked on an earlier day, or its due date. */
export type SuggestionReason = 'earlier' | 'overdue' | 'dueToday'

export interface Suggestion {
  task: Task
  reason: SuggestionReason
}

export interface DueGroup {
  state: DueState
  tasks: Task[]
}

const REASON_ORDER: readonly SuggestionReason[] = ['earlier', 'overdue', 'dueToday']
const DUE_ORDER: readonly DueState[] = ['overdue', 'today', 'tomorrow', 'thisWeek', 'later']

const byTitle = (a: Task, b: Task) => a.title.localeCompare(b.title)
const byDue = (a: Task, b: Task) =>
  (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || byTitle(a, b)

export function isOnMyDay(task: Task, today: string): boolean {
  return task.myDay === today
}

/** Today's picks: open ones first, then the ones already ticked off today. */
export function myDayTasks(tasks: readonly Task[], today: string): Task[] {
  return tasks
    .filter((t) => isOnMyDay(t, today))
    .sort((a, b) => Number(a.done) - Number(b.done) || byTitle(a, b))
}

function reasonFor(task: Task, today: string): SuggestionReason | null {
  if (task.done || isOnMyDay(task, today)) return null
  if (task.myDay !== null && daysUntil(task.myDay, today) < 0) return 'earlier'
  if (task.dueDate === null) return null
  const days = daysUntil(task.dueDate, today)
  if (days < 0) return 'overdue'
  return days === 0 ? 'dueToday' : null
}

/**
 * Open tasks worth adding to today: picked on an earlier day and not done,
 * overdue, or due today. Each once, under its first reason.
 */
export function suggestions(tasks: readonly Task[], today: string): Suggestion[] {
  return tasks
    .flatMap((task) => {
      const reason = reasonFor(task, today)
      return reason ? [{ task, reason }] : []
    })
    .sort(
      (a, b) =>
        REASON_ORDER.indexOf(a.reason) - REASON_ORDER.indexOf(b.reason) || byDue(a.task, b.task),
    )
}

/** Open starred tasks, soonest due first, then the undated ones. */
export function importantTasks(tasks: readonly Task[]): Task[] {
  return tasks
    .filter((t) => t.starred && !t.done)
    .sort((a, b) => {
      if ((a.dueDate === null) !== (b.dueDate === null)) return a.dueDate === null ? 1 : -1
      return byDue(a, b)
    })
}

/** Open dated tasks by how their day relates to today, earliest first. */
export function dueGroups(tasks: readonly Task[], today: string): DueGroup[] {
  const groups = new Map<DueState, Task[]>()
  for (const task of tasks) {
    if (task.done || task.dueDate === null) continue
    const state = dueState(task.dueDate, today)
    groups.set(state, [...(groups.get(state) ?? []), task])
  }
  return DUE_ORDER.filter((s) => groups.has(s)).map((state) => ({
    state,
    tasks: [...groups.get(state)!].sort(byDue),
  }))
}
