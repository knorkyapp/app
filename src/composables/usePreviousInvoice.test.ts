// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InvoiceExport } from '@/storage/Repository'
import { usePreviousInvoice } from './usePreviousInvoice'

const invoiceStatus = vi.fn()
vi.mock('@/integrations/lexware/invoices', () => ({
  invoiceStatus: (...a: unknown[]) => invoiceStatus(...a),
  createDraftInvoice: vi.fn(),
  invoiceUrl: (id: string) => id,
}))

const sent = (externalId: string, day: string): InvoiceExport =>
  ({
    id: externalId,
    clientId: 'c1',
    month: '2026-09',
    provider: 'lexware',
    externalId,
    totalCents: 100,
    currency: 'EUR',
    createdAt: `2026-10-${day}T10:00:00.000Z`,
  }) as InvoiceExport

describe('usePreviousInvoice', () => {
  beforeEach(() => invoiceStatus.mockReset())

  it('skips invoices deleted in Lexware and stops at the first one still there', async () => {
    invoiceStatus.mockImplementation(async (id: string) => (id === 'new' ? 'deleted' : 'exists'))
    const { previous, deletedOn, check } = usePreviousInvoice()

    await check([sent('new', '05'), sent('old', '01')], new Set(['lexware']))

    expect(previous.value?.externalId).toBe('old')
    expect(deletedOn.value).toBe('2026-10-05')
  })

  it('finds nothing when every invoice was deleted', async () => {
    invoiceStatus.mockResolvedValue('deleted')
    const { previous, deletedOn, check } = usePreviousInvoice()

    await check([sent('a', '05'), sent('b', '01')], new Set(['lexware']))

    expect(previous.value).toBeNull()
    expect(deletedOn.value).toBe('2026-10-05')
  })

  it('trusts the record without a key, and asks Lexware nothing', async () => {
    const { previous, check } = usePreviousInvoice()

    await check([sent('a', '05')], new Set())

    expect(previous.value?.externalId).toBe('a')
    expect(invoiceStatus).not.toHaveBeenCalled()
  })
})
