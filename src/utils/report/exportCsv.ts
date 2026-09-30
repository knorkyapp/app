import type { EntryQuery, TimeEntry } from '@/domain/types'
import { toCsv } from '@/utils/csv'
import { localDateKey } from '@/utils/contributions'
import type { MetaIndex } from './meta'
import type { Amount, ReportGroup, ReportResult } from './types'
import { APP_SLUG } from '@/config/app'

/** Already-translated column headings, so this module stays free of vue-i18n. */
export interface CsvLabels {
  group: string
  hours: string
  billableHours: string
  amount: string
  date: string
  client: string
  project: string
  task: string
  /** The linked issue's identifier — the "invoice item number" the invoice
   *  export needs. */
  identifier: string
  note: string
}

// exports are read by spreadsheets and by humans, so hours go out as a plain
// dot-decimal number rather than a locale-formatted one. toFixed, not
// Intl.NumberFormat: 'en' inserts a grouping comma at 1000, which a naive
// comma->dot replace would turn into a second decimal point ("1,500.00" ->
// "1.500.00").
const hours = (ms: number): string => (ms / 3_600_000).toFixed(2)

const money = (amounts: Amount[]): string =>
  amounts.map((a) => `${(a.cents / 100).toFixed(2)} ${a.currency}`).join(' + ')

/**
 * `groupLabel` translates a group's on-screen text — including the engine's
 * sentinel keys ('none' / 'untagged', see group.ts) into the current locale —
 * exactly like `ReportGroupTable` does. Without it the CSV would write the
 * engine's raw internal sentinel strings instead of what the screen shows.
 */
export function toOverviewCsv(
  result: ReportResult,
  labels: CsvLabels,
  groupLabel: (group: ReportGroup) => string,
): string {
  const rows: string[][] = [[labels.group, labels.hours, labels.billableHours, labels.amount]]
  const push = (group: ReportGroup, depth: number) => {
    rows.push([
      `${'  '.repeat(depth)}${groupLabel(group)}`,
      hours(group.ms),
      hours(group.billableMs),
      money(group.amounts),
    ])
    for (const child of group.children) push(child, depth + 1)
  }
  for (const group of result.groups) push(group, 0)
  rows.push([
    '',
    hours(result.totals.ms),
    hours(result.totals.billableMs),
    money(result.totals.amounts),
  ])
  return toCsv(rows)
}

export function toDetailedCsv(entries: TimeEntry[], index: MetaIndex, labels: CsvLabels): string {
  const rows: string[][] = [
    [
      labels.date,
      labels.client,
      labels.project,
      labels.task,
      labels.identifier,
      labels.note,
      labels.hours,
    ],
  ]
  for (const entry of entries) {
    const meta = index.of(entry.taskId)
    if (!meta) continue
    rows.push([
      localDateKey(new Date(entry.startTime)),
      meta.client?.name ?? '',
      meta.project?.name ?? '',
      meta.task.title,
      meta.identifier ?? '',
      entry.note,
      hours(entry.durationMs),
    ])
  }
  return toCsv(rows)
}

/**
 * `<slug>-report_<from>_<lastIncludedDay>.csv`. The range is exclusive at the
 * end, so the filename names the last day actually in the file. Both ends go
 * through `localDateKey` on a `Date` — never a raw ISO-string slice, which
 * only agrees with the local calendar day when the instant happens to land
 * on UTC midnight (it generally does not: EntryQuery boundaries are built
 * from local midnight, e.g. `localDateStartToIso` in utils/datetime.ts).
 */
export function reportFileName(query: EntryQuery): string {
  const last = new Date(query.to)
  last.setDate(last.getDate() - 1)
  return `${APP_SLUG}-report_${localDateKey(new Date(query.from))}_${localDateKey(last)}.csv`
}
