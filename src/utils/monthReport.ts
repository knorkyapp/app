import type { TimeEntry } from '@/domain/types'
import { localDateKey } from '@/utils/contributions'
import { computeEarnedCents } from '@/utils/clientStats'

/** A single task's aggregated time within a month report. */
export interface ReportTaskRow {
  taskId: string
  title: string
  projectName: string
  /** External issue identifier ("ENG-42", "#17") — the invoice item number. */
  identifier: string | null
  ms: number
  /** Money earned on this task in the month (cents), at its effective rate. */
  earnedCents: number
  /**
   * The effective hourly rate this row was billed at, in cents. Already tracked
   * internally; exposed because the invoice export needs it per line and
   * recovering it as `earnedCents / hours` would be wrong for any task whose
   * money was rounded.
   */
  rateCents: number
  /** false: a non-billable task; it earns nothing and gets no invoice line. */
  billable?: boolean
  /** ISO-8601 UTC start of this task's earliest entry in the month (for ordering). */
  firstStart: string
}

/** One client's table in a month report. */
export interface ClientReport {
  clientId: string
  clientName: string
  clientColor: string
  ms: number
  earnedCents: number
  currency: string
  tasks: ReportTaskRow[]
}

/** Resolved presentation data for a task (client + project + title + billing). */
export interface TaskMeta {
  clientId: string
  clientName: string
  clientColor: string
  projectName: string
  title: string
  /** External issue identifier, or null/absent when the task has no link. */
  identifier?: string | null
  /** Effective hourly rate in cents (task rate, falling back to client). */
  rateCents: number
  currency: string
  /** false: the task's time is shown but earns nothing and is not invoiced. */
  billable?: boolean
}

/**
 * Build a month report grouped into one table per client.
 * `monthKey` = "YYYY-MM" (local). Finished entries only; `metaOf` resolves a task
 * to its client/project/title (unresolvable tasks are skipped). `filterClientId`
 * = null keeps all clients, otherwise only that one. Tasks are aggregated and
 * sorted by when they were first started (earliest first); clients are ordered
 * by total worked, descending.
 */
export function buildMonthReport(
  entries: TimeEntry[],
  monthKey: string,
  metaOf: (taskId: string) => TaskMeta | undefined,
  filterClientId: string | null,
): ClientReport[] {
  // rate is tracked per task so money is billed from the task's total time (not
  // per entry) — rounding each slice would drift from the shown hours.
  type WorkingRow = ReportTaskRow
  const byClient = new Map<string, { report: ClientReport; tasks: Map<string, WorkingRow> }>()

  for (const e of entries) {
    if (e.endTime === null) continue
    const meta = metaOf(e.taskId)
    if (!meta) continue
    if (filterClientId !== null && meta.clientId !== filterClientId) continue
    if (localDateKey(new Date(e.startTime)).slice(0, 7) !== monthKey) continue

    let bucket = byClient.get(meta.clientId)
    if (!bucket) {
      bucket = {
        report: {
          clientId: meta.clientId,
          clientName: meta.clientName,
          clientColor: meta.clientColor,
          ms: 0,
          earnedCents: 0,
          currency: meta.currency,
          tasks: [],
        },
        tasks: new Map(),
      }
      byClient.set(meta.clientId, bucket)
    }
    bucket.report.ms += e.durationMs

    const existing = bucket.tasks.get(e.taskId)
    if (existing) {
      existing.ms += e.durationMs
      if (e.startTime < existing.firstStart) existing.firstStart = e.startTime
    } else
      bucket.tasks.set(e.taskId, {
        taskId: e.taskId,
        title: meta.title,
        projectName: meta.projectName,
        identifier: meta.identifier ?? null,
        ms: e.durationMs,
        earnedCents: 0,
        rateCents: meta.rateCents,
        billable: meta.billable !== false,
        firstStart: e.startTime,
      })
  }

  return [...byClient.values()]
    .map(({ report, tasks }) => {
      // earliest-started task first (ISO-8601 UTC compares chronologically)
      const rows = [...tasks.values()].sort((a, b) => a.firstStart.localeCompare(b.firstStart))
      let earnedCents = 0
      const tasksOut: ReportTaskRow[] = rows.map((row) => {
        const earned = row.billable === false ? 0 : computeEarnedCents(row.ms, row.rateCents)
        earnedCents += earned
        return { ...row, earnedCents: earned }
      })
      // client total = sum of the task amounts shown, so the column adds up
      return { ...report, earnedCents, tasks: tasksOut }
    })
    .sort((a, b) => b.ms - a.ms)
}
