import type { Client } from '@/domain/types'
import type { ClientReport, ReportTaskRow } from '@/utils/monthReport'
import { centsForHours } from '@/utils/clientStats'
import type { InvoiceDraft, InvoiceLine } from '@/integrations/invoicing/types'
import { clockNow } from '@/utils/clock'

export interface InvoiceDraftInput {
  report: ClientReport
  client: Client
  /** "YYYY-MM", local calendar month. */
  monthKey: string
  /** Already translated — this module stays free of vue-i18n. */
  unitName: string
  title: string
  /** Already translated, with the month already interpolated. */
  introduction: string
  /** The invoice date, "YYYY-MM-DD" on the local calendar: today unless the
   *  user picked another day. The work's own month is the service period. */
  invoiceDate: string
}

export interface InvoiceDraftResult {
  draft: InvoiceDraft
  /**
   * Sum of round(hours x rateCents) per line — what the tool will compute from
   * the two-decimal hours we send. Compare it against the report's own
   * `earnedCents`, which is computed from milliseconds: the two can differ by a
   * cent or two, and that difference belongs on screen rather than hidden.
   */
  expectedTotalCents: number
}

const round2 = (n: number): number => Math.round(n * 100) / 100

/**
 * The rows that become invoice lines: billable tasks with at least 0.01 h.
 * Under ~18 seconds rounds to nothing, and a zero-hour line bills nothing and
 * reads as a mistake; a non-billable task is not billed at all.
 */
export function invoiceRows(report: ClientReport): ReportTaskRow[] {
  return report.tasks.filter((row) => row.billable !== false && round2(row.ms / 3_600_000) > 0)
}

const pad = (n: number): string => String(n).padStart(2, '0')

/**
 * Local midnight on the last day of `monthKey`, serialised with its own UTC
 * offset.
 *
 * Built from a `Date` and the local calendar rather than by slicing a string:
 * an ISO slice only agrees with the local calendar day when the instant happens
 * to land on UTC midnight, which it generally does not. `new Date(y, m, 0)`
 * takes day zero of the *following* month, which is the last day of this one —
 * correct for 28, 29, 30 and 31-day months without a table.
 */
export function monthEndIso(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number)
  return localMidnightIso(new Date(year, month, 0, 0, 0, 0, 0))
}

/** Local midnight on `day` ("YYYY-MM-DD"), with its own UTC offset. */
export function dayIso(day: string): string {
  const [year, month, date] = day.split('-').map(Number)
  return localMidnightIso(new Date(year, month - 1, date, 0, 0, 0, 0))
}

/** Today on the local calendar, as "YYYY-MM-DD". */
export function todayKey(now: Date = new Date(clockNow())): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Local midnight on the first day of `monthKey`, with its own UTC offset. */
export function monthStartIso(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number)
  return localMidnightIso(new Date(year, month - 1, 1, 0, 0, 0, 0))
}

/** `date`'s local calendar day at midnight, in the format Lexware expects. */
function localMidnightIso(date: Date): string {
  const offsetMinutes = -date.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return `${stamp}T00:00:00.000${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/** The last day of `monthKey`, "YYYY-MM-DD". Day zero of the next month is
 *  the last of this one, for every month length. */
function monthLastDay(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number)
  return `${monthKey}-${pad(new Date(year, month, 0).getDate())}`
}

/**
 * One month of one client's tracked time, as a draft invoice for whichever
 * tool `contactId` belongs to; each provider maps it to its own request.
 *
 * Pure: no network, no stores, no translation. Everything locale-dependent is
 * passed in already translated, so the whole mapping is testable without a
 * component or a fake API.
 */
export function toInvoiceDraft(
  input: InvoiceDraftInput & { contactId: string | null },
): InvoiceDraftResult {
  const { report, client, monthKey, unitName, title, introduction, invoiceDate, contactId } = input

  if (!contactId) {
    // The UI blocks this path; reaching it means a caller skipped that check,
    // and an invoice addressed to nobody is worse than a crash.
    throw new Error(`client ${client.id} has no contact in the invoicing tool`)
  }

  const { taxType } = client
  // Forced here rather than trusting the stored value: a vat-free client must
  // never be able to emit a taxed line, whatever its rate field happens to say.
  const taxRatePercentage = taxType === 'vatfree' ? 0 : client.taxRatePercentage

  const lines: InvoiceLine[] = []
  let expectedTotalCents = 0

  for (const row of invoiceRows(report)) {
    const hours = round2(row.ms / 3_600_000)
    expectedTotalCents += centsForHours(hours, row.rateCents)

    // The issue id is the article name and the task describes it; without an
    // issue the task is the name, and no description.
    const line: InvoiceLine = {
      name: row.identifier || row.title,
      hours,
      unitPriceCents: row.rateCents,
    }
    if (row.identifier) line.description = row.title
    lines.push(line)
  }

  return {
    draft: {
      contactId,
      invoiceDate,
      serviceStart: `${monthKey}-01`,
      serviceEnd: monthLastDay(monthKey),
      title,
      introduction,
      unitName,
      currency: report.currency,
      taxType,
      taxRatePercentage,
      lines,
    },
    expectedTotalCents,
  }
}
