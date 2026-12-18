import type { AgentWork, DateRange, TimeEntry } from '@/domain/types'
import { byAgent, sumAgentWork, type AgentTotals } from '@/utils/agentWork'
import { isDueDate, localDay } from '@/utils/dueDate'

// The day review: what was tracked on one local day, one row per task.
// A day is written YYYY-MM-DD, like a due date. An entry belongs to the day
// it started on, as in a task's history.

/** One task's time on the day under review. */
export interface DayTaskRow {
  taskId: string
  /** Credited time on the day, the live share of a running entry included. */
  totalMs: number
  /** The task's entries that started on the day, newest first. */
  entries: TimeEntry[]
  /** True while one of those entries still runs: then the time cannot be edited. */
  running: boolean
}

/** The local midnight that starts `day`. */
function startOf(day: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** `day` moved by `days` calendar days (negative: back). Safe across DST changes. */
export function shiftDay(day: string, days: number): string {
  const d = startOf(day)
  return localDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days))
}

/** From the start of `day` up to the start of the next day, as stored instants. */
export function dayRange(day: string): DateRange {
  return { from: startOf(day).toISOString(), to: startOf(shiftDay(day, 1)).toISOString() }
}

/**
 * The day a link asks for, or yesterday: a value that is no day, or a day
 * after today, falls back to the default.
 */
export function reviewDay(value: unknown, today: string): string {
  if (typeof value === 'string' && isDueDate(value) && value <= today) return value
  return shiftDay(today, -1)
}

/**
 * The day's entries as one row per task, the most time first. `creditedMs`
 * says what an entry counts: its live share while it runs.
 */
export function summarizeDay(
  entries: readonly TimeEntry[],
  creditedMs: (entry: TimeEntry) => number,
): DayTaskRow[] {
  const byTask = new Map<string, DayTaskRow>()
  for (const entry of entries) {
    const row = byTask.get(entry.taskId) ?? {
      taskId: entry.taskId,
      totalMs: 0,
      entries: [],
      running: false,
    }
    byTask.set(entry.taskId, {
      ...row,
      totalMs: row.totalMs + creditedMs(entry),
      entries: [...row.entries, entry],
      running: row.running || entry.endTime === null,
    })
  }
  return [...byTask.values()]
    .map((row) => ({
      ...row,
      entries: [...row.entries].sort((a, b) => b.startTime.localeCompare(a.startTime)),
    }))
    .sort((a, b) => b.totalMs - a.totalMs || a.taskId.localeCompare(b.taskId))
}

/** The time of every row together. */
export function dayTotalMs(rows: readonly DayTaskRow[]): number {
  return rows.reduce((sum, row) => sum + row.totalMs, 0)
}

/**
 * The colours that tell the day's tasks apart, in the bar and beside each
 * row: the most-worked task gets the first. Mid-tone, so they read on a light
 * and a dark background alike; past the last, they start over.
 */
export const TASK_COLORS = [
  '#3b82f6',
  '#f59e0b',
  '#10b981',
  '#ef4444',
  '#8b5cf6',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#f97316',
  '#6366f1',
] as const

/** The colour of the row at `index` in the day's order. */
export function taskColor(index: number): string {
  return TASK_COLORS[index % TASK_COLORS.length]
}

/** The coding agents' work on one task (or none) on the day under review. */
export interface DayAgentGroup {
  /** null: work recorded without a task. */
  taskId: string | null
  totals: AgentTotals
  /** Each agent's share, the most time first. */
  agents: { agent: string; totals: AgentTotals }[]
}

/**
 * The day's agent work as one group per task, the most agent time first;
 * the work without a task comes last.
 */
export function groupAgentWorkByTask(rows: readonly AgentWork[]): DayAgentGroup[] {
  const byTask = new Map<string | null, AgentWork[]>()
  for (const row of rows) byTask.set(row.taskId, [...(byTask.get(row.taskId) ?? []), row])
  return [...byTask]
    .map(([taskId, list]) => ({
      taskId,
      totals: sumAgentWork(list),
      agents: [...byAgent(list)]
        .map(([agent, totals]) => ({ agent, totals }))
        .sort((a, b) => b.totals.workMs - a.totals.workMs || a.agent.localeCompare(b.agent)),
    }))
    .sort(
      (a, b) =>
        Number(a.taskId === null) - Number(b.taskId === null) ||
        b.totals.workMs - a.totals.workMs ||
        (a.taskId ?? '').localeCompare(b.taskId ?? ''),
    )
}
