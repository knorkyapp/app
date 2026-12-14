import type { TimeEntry } from '@/domain/types'
import { localDateKey } from '@/utils/contributions'
import type { TaskMeta } from '@/utils/monthReport'

/**
 * One day of a client's timesheet: from the first start to the last end, the
 * time worked, and the rest of that span as the break.
 */
export interface TimesheetDay {
  /** "YYYY-MM-DD", local */
  date: string
  /** 0 Sunday … 6 Saturday */
  weekday: number
  /** ISO start of the day's first entry, null on a day without work */
  start: string | null
  /** ISO end of the day's last entry */
  end: string | null
  /** credited time, as the month report counts it */
  workedMs: number
  /** the span from start to end that was not worked */
  breakMs: number
  /** the tasks worked on, in the order they were first started */
  tasks: string[]
}

export interface Timesheet {
  clientId: string
  clientName: string
  monthKey: string
  days: TimesheetDay[]
  workedMs: number
}

/**
 * One client's month as a timesheet, one row per day of the month (days
 * without work included, so it reads like a paper sheet). An entry counts on
 * the day it started, the same rule as the month report, so both show the
 * same total. Running entries are left out.
 */
export function buildTimesheet(
  entries: TimeEntry[],
  monthKey: string,
  clientId: string,
  metaOf: (taskId: string) => TaskMeta | undefined,
): Timesheet {
  const [year, month] = monthKey.split('-').map(Number)
  const dayCount = new Date(year, month, 0).getDate()
  const days: TimesheetDay[] = Array.from({ length: dayCount }, (_, i) => {
    const date = new Date(year, month - 1, i + 1)
    return {
      date: localDateKey(date),
      weekday: date.getDay(),
      start: null,
      end: null,
      workedMs: 0,
      breakMs: 0,
      tasks: [],
    }
  })
  const byDate = new Map(days.map((day) => [day.date, day]))

  let clientName = ''
  const sorted = [...entries].sort((a, b) => a.startTime.localeCompare(b.startTime))
  for (const e of sorted) {
    if (e.endTime === null || e.deletedAt) continue
    const meta = metaOf(e.taskId)
    if (!meta || meta.clientId !== clientId) continue
    const day = byDate.get(localDateKey(new Date(e.startTime)))
    if (!day) continue
    clientName = meta.clientName
    if (day.start === null || e.startTime < day.start) day.start = e.startTime
    if (day.end === null || e.endTime > day.end) day.end = e.endTime
    day.workedMs += e.durationMs
    if (!day.tasks.includes(meta.title)) day.tasks.push(meta.title)
  }

  let workedMs = 0
  for (const day of days) {
    if (day.start && day.end) {
      const span = Date.parse(day.end) - Date.parse(day.start)
      day.breakMs = Math.max(0, span - day.workedMs)
    }
    workedMs += day.workedMs
  }
  return { clientId, clientName, monthKey, days, workedMs }
}

/** A timesheet row in whole minutes, as both the printed sheet and the Excel file show it. */
export interface SheetRow {
  date: string
  weekday: number
  weekend: boolean
  /** minutes after the day's midnight; the end may pass 1440 on a shift past midnight */
  startMin: number | null
  endMin: number | null
  breakMin: number
  workedMin: number
  tasks: string[]
}

const MINUTE = 60_000

/**
 * Rounds a timesheet to whole minutes so that end − start − break is exactly
 * the time worked, on paper and in the spreadsheet's formula alike.
 */
export function sheetRows(sheet: Timesheet): SheetRow[] {
  return sheet.days.map((day) => {
    const weekend = day.weekday === 0 || day.weekday === 6
    if (!day.start || !day.end)
      return {
        date: day.date,
        weekday: day.weekday,
        weekend,
        startMin: null,
        endMin: null,
        breakMin: 0,
        workedMin: 0,
        tasks: [],
      }
    const midnight = new Date(`${day.date}T00:00:00`).getTime()
    const startMin = Math.round((Date.parse(day.start) - midnight) / MINUTE)
    const endMin = Math.max(startMin, Math.round((Date.parse(day.end) - midnight) / MINUTE))
    const workedMin = Math.min(Math.round(day.workedMs / MINUTE), endMin - startMin)
    return {
      date: day.date,
      weekday: day.weekday,
      weekend,
      startMin,
      endMin,
      breakMin: endMin - startMin - workedMin,
      workedMin,
      tasks: day.tasks,
    }
  })
}
