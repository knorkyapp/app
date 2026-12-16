// Where a Super Productivity day's work goes on the clock. SP keeps only how
// long each task was worked on per day, but also when the work of a day began
// and ended, per project. From these each entry gets a place: one after
// another, never two at once, as close to the real hours as they tell.

import { localDateKey } from '@/utils/contributions'
import { DEFAULT_START_MINUTES } from '@/utils/manualEntry'
import type { PlannedEntry } from './superProductivityImport'

/** One task's total on one local day, YYYY-MM-DD. */
export interface DayWork {
  taskKey: string
  clientKey: string
  date: string
  ms: number
}

interface Span {
  start: number
  end: number
}

/** When a day's work began and ended: over everything, and per SP project. */
interface DaySpan {
  whole: Span
  byClient: Map<string, Span>
}
export type DaySpans = Map<string, DaySpan>

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const entriesOf = (v: unknown): [string, unknown][] => (isRecord(v) ? Object.entries(v) : [])

const union = (a: Span | undefined, b: Span): Span =>
  a ? { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) } : b

/** The local midnights around a day. Not +24h: a day with a clock change is 23 or 25 hours. */
function dayBounds(date: string): Span {
  const [y, m, d] = date.split('-').map(Number)
  return { start: new Date(y, m - 1, d).getTime(), end: new Date(y, m - 1, d + 1).getTime() }
}

/** 09:00 local on `date`: the start when SP does not know when the work began. */
export function defaultDayStart(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d, 0, DEFAULT_START_MINUTES).getTime()
}

/** A span that makes sense and begins on its own day, else null. */
function readSpan(date: string, raw: unknown): Span | null {
  if (!isRecord(raw)) return null
  const { s, e } = raw
  if (typeof s !== 'number' || typeof e !== 'number' || !(e > s)) return null
  const day = dayBounds(date)
  return s >= day.start && s < day.end ? { start: s, end: e } : null
}

/**
 * Reads SP's `timeTracking` stores (the live one and those of the archives):
 * `{ project | tag: { id: { day: { s, e } } } }`.
 */
export function readDaySpans(stores: unknown[]): DaySpans {
  const spans: DaySpans = new Map()
  for (const store of stores) {
    if (!isRecord(store)) continue
    for (const kind of ['project', 'tag'] as const) {
      for (const [id, days] of entriesOf(store[kind])) {
        for (const [date, raw] of entriesOf(days)) {
          const span = readSpan(date, raw)
          if (!span) continue
          const known = spans.get(date)
          const byClient = new Map(known?.byClient)
          if (kind === 'project') byClient.set(id, union(byClient.get(id), span))
          spans.set(date, { whole: union(known?.whole, span), byClient })
        }
      }
    }
  }
  return spans
}

/**
 * One finished entry per task and day. A day's clients follow each other in
 * the order their work began, each from its real start where there is room.
 * The order of one client's tasks is not known: they keep the backup's.
 */
export function placeDayWork(work: DayWork[], spans: DaySpans, nowMs: number): PlannedEntry[] {
  const byDate = new Map<string, DayWork[]>()
  for (const w of work) {
    const day = byDate.get(w.date)
    if (day) day.push(w)
    else byDate.set(w.date, [w])
  }
  return [...byDate].flatMap(([date, day]) => placeDay(date, day, spans.get(date), nowMs))
}

function placeDay(
  date: string,
  work: DayWork[],
  span: DaySpan | undefined,
  nowMs: number,
): PlannedEntry[] {
  const bounds = dayBounds(date)
  const total = work.reduce((sum, w) => sum + w.ms, 0)
  // today never runs past the present, no day past its midnight
  const isToday = nowMs >= bounds.start && nowMs < bounds.end
  const latestEnd = isToday ? nowMs : bounds.end

  const wanted = span?.whole.start ?? defaultDayStart(date)
  let cursor = Math.max(bounds.start, Math.min(wanted, latestEnd - total))
  // Time typed into SP by hand can be more than the hours it recorded: then
  // the work runs on past their end.
  const fits = span !== undefined && cursor + total <= span.whole.end
  const end = fits ? Math.min(span.whole.end, latestEnd) : latestEnd

  const startOf = (clientKey: string) => span?.byClient.get(clientKey)?.start ?? cursor
  const clients = [...new Set(work.map((w) => w.clientKey))]
    .map((key) => ({ key, start: startOf(key) }))
    .sort((a, b) => a.start - b.start)

  let left = total
  const placed: PlannedEntry[] = []
  for (const client of clients) {
    // as late as its real start, but leaving room for all that is still to come
    cursor = Math.max(cursor, Math.min(client.start, end - left))
    for (const w of work) {
      if (w.clientKey !== client.key) continue
      placed.push({
        taskKey: w.taskKey,
        startTime: new Date(cursor).toISOString(),
        endTime: new Date(cursor + w.ms).toISOString(),
      })
      cursor += w.ms
      left -= w.ms
    }
  }
  return placed
}

export const entryDay = (startTime: string): string => localDateKey(new Date(startTime))
