import type { Client } from '@/domain/types'
import type { ClientReport } from '@/utils/monthReport'
import type {
  LexwareInvoiceDraft,
  LexwareLineItem,
  LexwareUnitPrice,
} from '@/integrations/lexware/types'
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
  draft: LexwareInvoiceDraft
  /**
   * Sum of round(hours x rateCents) per line — what Lexware will compute from
   * the two-decimal hours we send. Compare it against the report's own
   * `earnedCents`, which is computed from milliseconds: the two can differ by a
   * cent or two, and that difference belongs on screen rather than hidden.
   */
  expectedTotalCents: number
}

const round2 = (n: number): number => Math.round(n * 100) / 100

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

/**
 * One month of one client's tracked time, as a Lexware draft invoice.
 *
 * Pure: no network, no stores, no translation. Everything locale-dependent is
 * passed in already translated, so the whole mapping is testable without a
 * component or a fake API.
 */
export function toInvoiceDraft(input: InvoiceDraftInput): InvoiceDraftResult {
  const { report, client, monthKey, unitName, title, introduction, invoiceDate } = input

  const contactId = client.lexwareContactId
  if (!contactId) {
    // The UI blocks this path; reaching it means a caller skipped that check,
    // and an invoice addressed to nobody is worse than a crash.
    throw new Error(`client ${client.id} has no Lexware contact`)
  }

  const { taxType } = client
  // Forced here rather than trusting the stored value: a vat-free client must
  // never be able to emit a taxed line, whatever its rate field happens to say.
  const taxRatePercentage = taxType === 'vatfree' ? 0 : client.taxRatePercentage
  const currency = report.currency

  const lineItems: LexwareLineItem[] = []
  let expectedTotalCents = 0

  for (const row of report.tasks) {
    const quantity = round2(row.ms / 3_600_000)
    // Under ~18 seconds of tracked time rounds to nothing. A zero-hour line
    // bills nothing and reads as a mistake on the invoice.
    if (quantity === 0) continue

    const amount = round2(row.rateCents / 100)
    expectedTotalCents += Math.round(quantity * row.rateCents)

    // Exactly one amount field, chosen by the tax type: net (and vatfree) lead
    // with net, gross leads with gross. The API computes the other side.
    const unitPrice: LexwareUnitPrice =
      taxType === 'gross'
        ? { currency, grossAmount: amount, taxRatePercentage }
        : { currency, netAmount: amount, taxRatePercentage }

    // The issue id is the article name and the task describes it; without an
    // issue the task is the name. No description then rather than '': an
    // empty one prints a blank line.
    const item: LexwareLineItem = {
      type: 'custom',
      name: row.identifier || row.title,
      quantity,
      unitName,
      unitPrice,
    }
    if (row.identifier) item.description = row.title
    lineItems.push(item)
  }

  return {
    draft: {
      voucherDate: dayIso(invoiceDate),
      address: { contactId },
      lineItems,
      totalPrice: { currency },
      taxConditions: { taxType },
      // the month the hours were tracked in; the offsets can differ across a
      // daylight-saving change, and each date carries its own
      shippingConditions: {
        shippingType: 'serviceperiod',
        shippingDate: monthStartIso(monthKey),
        shippingEndDate: monthEndIso(monthKey),
      },
      title,
      introduction,
    },
    expectedTotalCents,
  }
}
