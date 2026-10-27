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
 * Time worked on the local days from `from` to `to`, both included, summed
 * from per-day totals keyed "YYYY-MM-DD". Used for the calendar's week total.
 */
export function totalMsBetween(daily: Map<string, number>, from: Date, to: Date): number {
  let total = 0
  const day = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  while (day.getTime() <= to.getTime()) {
    total += daily.get(localDateKey(day)) ?? 0
    day.setDate(day.getDate() + 1)
  }
  return total
}

/** Clock time beyond the credited time that this rule lets pass unexplained. */
const SLACK_MS = 60_000

/** Finished entries' clock spans, parsed once and sorted by start. */
interface Spans {
  list: { entry: TimeEntry; start: number; end: number }[]
  /** The longest span: no entry starting earlier than `from - longest` reaches `from`. */
  longest: number
}

function spansOf(entries: TimeEntry[]): Spans {
  const list = []
  let longest = 0
  for (const entry of entries) {
    if (entry.endTime === null) continue
    const start = Date.parse(entry.startTime)
    const end = Date.parse(entry.endTime)
    if (!(end > start)) continue
    list.push({ entry, start, end })
    longest = Math.max(longest, end - start)
  }
  list.sort((a, b) => a.start - b.start)
  return { list, longest }
}

/** Index of the first span starting at or after `t`. */
function firstFrom(list: Spans['list'], t: number): number {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].start < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * The part of `from`..`to` during which other finished entries ran: the union
 * of their clock spans clipped to that range, so two timers beside each other
 * count once. Only spans that can reach the range are looked at.
 */
function besideOthersMs(spans: Spans, self: TimeEntry, from: number, to: number): number {
  let total = 0
  let curStart = 0
  let curEnd = -Infinity
  for (let i = firstFrom(spans.list, from - spans.longest); i < spans.list.length; i++) {
    const o = spans.list[i]
    if (o.start >= to) break
    if (o.entry === self) continue
    const s = Math.max(from, o.start)
    const e = Math.min(to, o.end)
    if (e <= s) continue
    // sorted by start, so the clipped starts only grow: merge as we go
    if (s <= curEnd) curEnd = Math.max(curEnd, e)
    else {
      if (curEnd > curStart) total += curEnd - curStart
      curStart = s
      curEnd = e
    }
  }
  if (curEnd > curStart) total += curEnd - curStart
  return total
}

/**
 * Where an entry's block ends. Its clock span, unless the entry is credited
 * less than that and other timers do not account for the rest: an entry that
 * ran beside others holds only its share of its clock time (its history row
 * says "shared"), but one stopped days after its credit stopped accruing — a
 * timer found still running after a gap — would paint days nobody worked.
 * That block ends where its credited time ends, as the reports count it.
 */
function blockEnd(spans: () => Spans, e: TimeEntry, endTime: string): Date {
  const start = Date.parse(e.startTime)
  const end = Date.parse(endTime)
  const surplus = end - start - e.durationMs
  if (e.durationMs <= 0 || surplus < SLACK_MS) return new Date(end)
  if (surplus <= besideOthersMs(spans(), e, start, end) + SLACK_MS) return new Date(end)
  return new Date(start + e.durationMs)
}

/**
 * Build calendar events from finished time entries that pass `keep` (the client
 * scope filter). `titleOf` resolves a task id to its display title. Each block
 * is as long as the entry is credited, see `blockEnd`.
 */
export function buildCalendarEvents(
  entries: TimeEntry[],
  keep: (taskId: string) => boolean,
  titleOf: (taskId: string) => string,
): CalEvent[] {
  const out: CalEvent[] = []
  let spans: Spans | null = null // built on first need: most entries are not shared
  const allSpans = () => (spans ??= spansOf(entries))
  for (const e of entries) {
    if (e.endTime === null || !keep(e.taskId)) continue
    out.push({
      taskId: e.taskId,
      title: titleOf(e.taskId),
      start: new Date(e.startTime),
      end: blockEnd(allSpans, e, e.endTime),
    })
  }
  return out
}
