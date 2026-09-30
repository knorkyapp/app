import type { TimeEntry } from '@/domain/types'
import { localDateKey } from '@/utils/contributions'

/** A tracked session shaped for the calendar view. */
export interface CalEvent {
  taskId: string
  title: string
  start: Date
  end: Date
}

/**
 * One all-day event per local day, titled `labelFor(distinctTaskCount)` — e.g.
 * "3 tasks". Used by the month view so each day shows a single labeled box.
 */
export function buildDayCountEvents(
  events: CalEvent[],
  labelFor: (taskCount: number) => string,
): CalEvent[] {
  const byDay = new Map<string, { y: number; m: number; d: number; taskIds: Set<string> }>()
  for (const e of events) {
    const key = localDateKey(e.start)
    let g = byDay.get(key)
    if (!g) {
      g = {
        y: e.start.getFullYear(),
        m: e.start.getMonth(),
        d: e.start.getDate(),
        taskIds: new Set(),
      }
      byDay.set(key, g)
    }
    g.taskIds.add(e.taskId)
  }
  return [...byDay.values()].map((g) => ({
    taskId: '',
    title: labelFor(g.taskIds.size),
    start: new Date(g.y, g.m, g.d, 0, 0),
    end: new Date(g.y, g.m, g.d, 23, 59),
  }))
}

/**
 * Merge events whose time ranges overlap or touch into single blocks (union of
 * intervals), regardless of task — so parallel and back-to-back work collapses
 * into one block. The block title is `labelFor(distinctTaskCount)`.
 * Used by the compact Dashboard calendar.
 */
export function mergeOverlappingEvents(
  events: CalEvent[],
  labelFor: (taskCount: number) => string,
): CalEvent[] {
  if (events.length === 0) return []
  const sorted = [...events].sort((a, b) => a.start.getTime() - b.start.getTime())
  const blocks: { start: Date; end: Date; taskIds: Set<string>; taskId: string; title: string }[] =
    []
  for (const e of sorted) {
    const last = blocks[blocks.length - 1]
    // overlap or touch (e starts before/at the current block's end)
    if (last && e.start.getTime() <= last.end.getTime()) {
      if (e.end.getTime() > last.end.getTime()) last.end = e.end
      last.taskIds.add(e.taskId)
    } else {
      blocks.push({
        start: e.start,
        end: e.end,
        taskIds: new Set([e.taskId]),
        taskId: e.taskId,
        title: e.title,
      })
    }
  }
  return blocks.map((b) =>
    // a single-task block keeps its name + stays clickable; parallel work shows the count
    b.taskIds.size === 1
      ? { taskId: b.taskId, title: b.title, start: b.start, end: b.end }
      : { taskId: '', title: labelFor(b.taskIds.size), start: b.start, end: b.end },
  )
}

/**
 * Build calendar events from finished time entries that pass `keep` (the client
 * scope filter). `titleOf` resolves a task id to its display title.
 */
export function buildCalendarEvents(
  entries: TimeEntry[],
  keep: (taskId: string) => boolean,
  titleOf: (taskId: string) => string,
): CalEvent[] {
  const out: CalEvent[] = []
  for (const e of entries) {
    if (e.endTime === null || !keep(e.taskId)) continue
    out.push({
      taskId: e.taskId,
      title: titleOf(e.taskId),
      start: new Date(e.startTime),
      end: new Date(e.endTime),
    })
  }
  return out
}
