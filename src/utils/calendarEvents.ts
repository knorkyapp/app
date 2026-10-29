import type { TimeEntry } from '@/domain/types'
import { localDateKey } from '@/utils/contributions'

/** A tracked session shaped for the calendar view. */
export interface CalEvent {
  taskId: string
  title: string
  start: Date
  end: Date
  /** The task's project colour, for the block's edge */
  color?: string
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

/** One task inside a calendar block, with the time it got there. */
export interface BlockTask {
  taskId: string
  title: string
  ms: number
  color?: string
}

/**
 * A stretch of work as the week and day views draw it: one task, or several
 * that ran beside or right after each other. `taskId` is set only for one.
 */
export interface CalBlock extends CalEvent {
  tasks: BlockTask[]
}

export interface BlockOptions {
  /** The shortest a block is drawn: a 3-minute entry still needs a line of text. */
  minMs: number
  /** A pause up to this long between entries of a task in a block joins them. */
  gapMs: number
}

/**
 * Group a day's sessions into the blocks the calendar draws. A session joins
 * the block before it when it starts before that block's drawn end (its real
 * end, or `minMs` after its start for a short one), so no two blocks are drawn
 * over each other; and when a task already in the block carries on after a
 * pause of up to `gapMs`. A block of one task keeps its name and stays
 * clickable; one of several is titled `labelFor(count)` and lists them.
 */
export function groupIntoBlocks(
  events: CalEvent[],
  labelFor: (taskCount: number) => string,
  { minMs, gapMs }: BlockOptions,
): CalBlock[] {
  const sorted = [...events].sort((a, b) => a.start.getTime() - b.start.getTime())
  const blocks: { day: string; start: Date; end: Date; tasks: Map<string, BlockTask> }[] = []
  for (const e of sorted) {
    const last = blocks[blocks.length - 1]
    const s = e.start.getTime()
    const joins =
      last !== undefined &&
      last.day === localDateKey(e.start) &&
      (s < Math.max(last.end.getTime(), last.start.getTime() + minMs) ||
        (last.tasks.has(e.taskId) && s - last.end.getTime() <= gapMs))
    const block = joins
      ? last
      : { day: localDateKey(e.start), start: e.start, end: e.end, tasks: new Map() }
    if (!joins) blocks.push(block)
    if (e.end.getTime() > block.end.getTime()) block.end = e.end
    const task = block.tasks.get(e.taskId) ?? {
      taskId: e.taskId,
      title: e.title,
      ms: 0,
      color: e.color,
    }
    task.ms += e.end.getTime() - s
    block.tasks.set(e.taskId, task)
  }
  return blocks.map((b) => {
    const tasks = [...b.tasks.values()].sort((x, y) => y.ms - x.ms)
    const one = tasks.length === 1
    // several tasks share an edge colour only when they are all of one project's
    const color = tasks.every((t) => t.color === tasks[0].color) ? tasks[0].color : undefined
    return {
      taskId: one ? tasks[0].taskId : '',
      title: one ? tasks[0].title : labelFor(tasks.length),
      start: b.start,
      end: b.end,
      color,
      tasks,
    }
  })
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
 * scope filter). `titleOf` resolves a task id to its display title, `colorOf`
 * to its project's colour. Each block is as long as the entry is credited, see
 * `blockEnd`.
 */
export function buildCalendarEvents(
  entries: TimeEntry[],
  keep: (taskId: string) => boolean,
  titleOf: (taskId: string) => string,
  colorOf: (taskId: string) => string | undefined = () => undefined,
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
      color: colorOf(e.taskId),
    })
  }
  return out
}
