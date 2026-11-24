// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  dayIso,
  invoiceRows,
  monthEndIso,
  monthStartIso,
  todayKey,
  toInvoiceDraft as toNeutralDraft,
  type InvoiceDraftInput,
} from './toInvoiceDraft'
import { toLexwareDraft } from '@/integrations/lexware/provider'
import type { Client } from '@/domain/types'
import type { ClientReport, ReportTaskRow } from '@/utils/monthReport'

const client = (over: Partial<Client> = {}): Client => ({
  id: 'c1',
  workspaceId: 'w1',
  name: 'Acme',
  color: '#3257e8',
  icon: '',
  hourlyRateCents: 9500,
  currency: 'EUR',
  lexwareContactId: 'lex-1',
  sevdeskContactId: null,
  easybillCustomerId: null,
  taxType: 'net',
  taxRatePercentage: 19,
  goals: [],
  archived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  ...over,
})

const task = (over: Partial<ReportTaskRow> = {}): ReportTaskRow => ({
  taskId: 't1',
  title: 'Build the thing',
  projectName: 'P',
  identifier: null,
  ms: 2 * 3_600_000,
  earnedCents: 19000,
  rateCents: 9500,
  firstStart: '2026-09-03T09:00:00.000Z',
  ...over,
})

const report = (tasks: ReportTaskRow[], over: Partial<ClientReport> = {}): ClientReport => ({
  clientId: 'c1',
  clientName: 'Acme',
  clientColor: '#3257e8',
  ms: tasks.reduce((sum, t) => sum + t.ms, 0),
  earnedCents: tasks.reduce((sum, t) => sum + t.earnedCents, 0),
  currency: 'EUR',
  tasks,
  ...over,
})

const base = {
  monthKey: '2026-09',
  unitName: 'Stunde',
  title: 'Rechnung',
  introduction: 'Leistungen',
  invoiceDate: '2026-10-05',
}

/**
 * The draft as Lexware Office receives it: the provider-neutral draft for the
 * client's Lexware contact, mapped by the Lexware provider. Every expectation
 * below predates the provider seam, so they prove the seam changed nothing.
 */
function toInvoiceDraft(input: InvoiceDraftInput) {
  const result = toNeutralDraft({ ...input, contactId: input.client.lexwareContactId })
  return { ...result, draft: toLexwareDraft(result.draft) }
}

describe('toInvoiceDraft, provider-neutral', () => {
  it('carries hours, the rate in cents, the dates and the tax of the client', () => {
    const { draft } = toNeutralDraft({
      ...base,
      contactId: 'x-1',
      client: client({ currency: 'EUR' }),
      report: report([task({ identifier: 'ENG-42', title: 'Fix login', ms: 1.5 * 3_600_000 })]),
    })
    expect(draft).toEqual({
      contactId: 'x-1',
      invoiceDate: '2026-10-05',
      serviceStart: '2026-09-01',
      serviceEnd: '2026-09-30',
      title: 'Rechnung',
      introduction: 'Leistungen',
      unitName: 'Stunde',
      currency: 'EUR',
      taxType: 'net',
      taxRatePercentage: 19,
      lines: [{ name: 'ENG-42', description: 'Fix login', hours: 1.5, unitPriceCents: 9500 }],
    })
  })
})

describe('toInvoiceDraft', () => {
  /** Dated the day it is written (or the day picked), not the month's end. */
  it('dates the invoice on the given day, at local midnight', () => {
    const { draft } = toInvoiceDraft({ ...base, client: client(), report: report([task()]) })

    expect(draft.voucherDate).toBe(dayIso('2026-10-05'))
    expect(draft.voucherDate).toMatch(/^2026-10-05T00:00:00\.000[+-]\d{2}:\d{2}$/)
  })

  /** Lexware refuses an invoice without one (406), and German law wants it. */
  it('states the month as the service period', () => {
    const { draft } = toInvoiceDraft({ ...base, client: client(), report: report([task()]) })

    expect(draft.shippingConditions).toEqual({
      shippingType: 'serviceperiod',
      shippingDate: monthStartIso('2026-09'),
      shippingEndDate: monthEndIso('2026-09'),
    })
    expect(draft.shippingConditions.shippingDate).toMatch(
      /^2026-09-01T00:00:00\.000[+-]\d{2}:\d{2}$/,
    )
  })

  it('makes one custom line per task, in the report order', () => {
    const { draft } = toInvoiceDraft({
      ...base,
      client: client(),
      report: report([
        task({ taskId: 't1', title: 'First' }),
        task({ taskId: 't2', title: 'Second' }),
      ]),
    })
    expect(draft.lineItems.map((l) => l.name)).toEqual(['First', 'Second'])
    expect(draft.lineItems[0]).toMatchObject({
      type: 'custom',
      quantity: 2,
      unitName: 'Stunde',
    })
    // toEqual, not toMatchObject: toMatchObject ignores extra keys, so it would
    // not notice a bug that set both netAmount and grossAmount at once.
    expect(draft.lineItems[0].unitPrice).toEqual({
      currency: 'EUR',
      netAmount: 95,
      taxRatePercentage: 19,
    })
  })

  /** The issue id is the article name, the task its description. */
  it('names a line after its issue, and describes it with the task', () => {
    const { draft } = toInvoiceDraft({
      ...base,
      client: client(),
      report: report([task({ identifier: 'ENG-42', title: 'Fix login' })]),
    })
    expect(draft.lineItems[0]).toMatchObject({ name: 'ENG-42', description: 'Fix login' })
  })

  it('names a line after its task, with no description, when there is no issue', () => {
    const { draft } = toInvoiceDraft({
      ...base,
      client: client(),
      report: report([task({ identifier: null, title: 'Fix login' })]),
    })
    expect(draft.lineItems[0].name).toBe('Fix login')
    expect('description' in draft.lineItems[0]).toBe(false)
  })

  it('leads with netAmount for a net client', () => {
    const { draft } = toInvoiceDraft({ ...base, client: client(), report: report([task()]) })
    expect(draft.lineItems[0].unitPrice.netAmount).toBe(95)
    expect(draft.lineItems[0].unitPrice.grossAmount).toBeUndefined()
  })

  it('leads with grossAmount for a gross client', () => {
    const { draft } = toInvoiceDraft({
      ...base,
      client: client({ taxType: 'gross' }),
      report: report([task()]),
    })
    expect(draft.lineItems[0].unitPrice.grossAmount).toBe(95)
    expect(draft.lineItems[0].unitPrice.netAmount).toBeUndefined()
    expect(draft.taxConditions.taxType).toBe('gross')
  })

  it('forces 0% and netAmount for a vat-free client, whatever the stored rate says', () => {
    const { draft } = toInvoiceDraft({
      ...base,
      client: client({ taxType: 'vatfree', taxRatePercentage: 19 }),
      report: report([task()]),
    })
    expect(draft.lineItems[0].unitPrice.taxRatePercentage).toBe(0)
    expect(draft.lineItems[0].unitPrice.netAmount).toBe(95)
  })

  it('rounds hours to two decimals', () => {
    const { draft: a } = toInvoiceDraft({
      ...base,
      client: client(),
      report: report([task({ ms: 5_555_000 })]), // 1.5430555… h
    })
    expect(a.lineItems[0].quantity).toBe(1.54)

    // 1.5497222… h sits above the 1.545 boundary: rounding takes it to 1.55,
    // while truncation would leave it at 1.54. The case above alone cannot
    // tell rounding from truncation — both give 1.54 either way — so this one
    // is what actually pins Math.round rather than Math.floor/toFixed-style
    // truncation, which would systematically under-bill.
    const { draft: b } = toInvoiceDraft({
      ...base,
      client: client(),
      report: report([task({ ms: 5_579_000 })]), // 1.5497222… h
    })
    expect(b.lineItems[0].quantity).toBe(1.55)
  })

  it('drops a task whose hours round to zero', () => {
    const { draft } = toInvoiceDraft({
      ...base,
      client: client(),
      report: report([task({ ms: 10_000 })]), // 0.0027 h
    })
    expect(draft.lineItems).toEqual([])
  })

  it('reports the total Lexware will compute, which can differ from the report', () => {
    const { expectedTotalCents } = toInvoiceDraft({
      ...base,
      client: client(),
      report: report([task({ ms: 5_555_000, earnedCents: 14660, rateCents: 9500 })]),
    })
    // 1.54 h x 9500 cents = 14630, not the 14660 the millisecond maths gives
    expect(expectedTotalCents).toBe(14630)
  })

  it('rounds expectedTotalCents per line, not once for the whole invoice', () => {
    // Three identical lines: 0.33 h (1,188,000 ms) at 95.80/h (9580 cents).
    // quantity * rateCents = 3161.40 exactly, and 0.40 rounds DOWN, so each
    // line contributes round(3161.40) = 3161. Per-line total: 3161 x 3 = 9483.
    //
    // A total-level implementation that summed the exact hours first (0.99 h)
    // and rounded once against the total would instead get
    // round(0.99 x 9580) = round(9484.20) = 9484 — one cent higher, and the
    // wrong number for what Lexware actually bills per line.
    const { expectedTotalCents } = toInvoiceDraft({
      ...base,
      client: client(),
      report: report([
        task({ taskId: 't1', ms: 1_188_000, rateCents: 9580 }),
        task({ taskId: 't2', ms: 1_188_000, rateCents: 9580 }),
        task({ taskId: 't3', ms: 1_188_000, rateCents: 9580 }),
      ]),
    })
    expect(expectedTotalCents).toBe(9483)
  })

  it('sends only the currency in totalPrice, never a total', () => {
    const { draft } = toInvoiceDraft({ ...base, client: client(), report: report([task()]) })
    expect(draft.totalPrice).toEqual({ currency: 'EUR' })
  })

  it('addresses the stored Lexware contact', () => {
    const { draft } = toInvoiceDraft({ ...base, client: client(), report: report([task()]) })
    expect(draft.address).toEqual({ contactId: 'lex-1' })
  })

  it('throws rather than send an invoice with no customer', () => {
    expect(() =>
      toInvoiceDraft({
        ...base,
        client: client({ lexwareContactId: null }),
        report: report([task()]),
      }),
    ).toThrow()
  })
})

describe('monthEndIso', () => {
  it('lands on the last day of the month, not the first of the next', () => {
    expect(monthEndIso('2026-09')).toMatch(/^2026-09-30T00:00:00\.000[+-]\d{2}:\d{2}$/)
    expect(monthEndIso('2026-02')).toMatch(/^2026-02-28T00:00:00\.000[+-]\d{2}:\d{2}$/)
    expect(monthEndIso('2024-02')).toMatch(/^2024-02-29T00:00:00\.000[+-]\d{2}:\d{2}$/) // leap year
    expect(monthEndIso('2026-12')).toMatch(/^2026-12-31T00:00:00\.000[+-]\d{2}:\d{2}$/)
  })

  it('names the local day even for a month ending across a DST change', () => {
    // October ends after Europe's clocks go back; the day must still read 31.
    expect(monthEndIso('2026-10')).toMatch(/^2026-10-31T00:00:00\.000/)
  })
})

describe('monthStartIso', () => {
  it('lands on the first day of the month, in local time', () => {
    expect(monthStartIso('2026-09')).toMatch(/^2026-09-01T00:00:00\.000[+-]\d{2}:\d{2}$/)
    expect(monthStartIso('2026-01')).toMatch(/^2026-01-01T00:00:00\.000/)
  })
})

describe('todayKey', () => {
  it('names the local calendar day', () => {
    expect(todayKey(new Date(2026, 9, 5, 23, 30))).toBe('2026-10-05')
    expect(todayKey(new Date(2026, 0, 1, 0, 5))).toBe('2026-01-01')
  })
})

describe('invoice lines left out', () => {
  it('bills no line for a non-billable task', () => {
    const { draft, expectedTotalCents } = toNeutralDraft({
      ...base,
      contactId: 'lex-1',
      client: client(),
      report: report([
        task({ title: 'Billed' }),
        task({ taskId: 't2', title: 'Internal', billable: false }),
      ]),
    })
    expect(draft.lines.map((l) => l.name)).toEqual(['Billed'])
    expect(expectedTotalCents).toBe(19_000)
  })

  it('rounds an exact half cent up in the expected total', () => {
    const { expectedTotalCents } = toNeutralDraft({
      ...base,
      contactId: 'lex-1',
      client: client(),
      report: report([task({ ms: 0.29 * 3_600_000, rateCents: 6550 })]),
    })
    expect(expectedTotalCents).toBe(1900)
  })

  it('lists no rows when all are tiny or non-billable', () => {
    const rows = [task({ ms: 10_000 }), task({ taskId: 't2', billable: false })]
    expect(invoiceRows(report(rows))).toEqual([])
    expect(invoiceRows(report([...rows, task({ taskId: 't3' })])).map((r) => r.taskId)).toEqual([
      't3',
    ])
  })
})
