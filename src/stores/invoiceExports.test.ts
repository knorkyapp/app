// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useInvoiceExportsStore } from './invoiceExports'

const row = (over: Partial<Record<string, unknown>> = {}) => ({
  id: 'e1',
  clientId: 'c1',
  month: '2026-09',
  provider: 'lexware',
  externalId: 'inv-1',
  totalCents: 1000,
  currency: 'EUR',
  createdAt: '2026-09-30T10:00:00.000Z',
  updatedAt: '2026-09-30T10:00:00.000Z',
  deletedAt: null,
  ...over,
})

describe('invoiceExports store', () => {
  let repo: ReturnType<typeof createMemoryAdapter>

  beforeEach(() => {
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
  })

  it('loads records', async () => {
    vi.spyOn(repo, 'listInvoiceExports').mockResolvedValue([row()])
    const store = useInvoiceExportsStore()
    await store.load()
    expect(store.items).toHaveLength(1)
    expect(store.error).toBeNull()
  })

  it('keeps a load failure in error instead of throwing', async () => {
    vi.spyOn(repo, 'listInvoiceExports').mockRejectedValue(new Error('db gone'))
    const store = useInvoiceExportsStore()
    await store.load()
    expect(store.error).toBe('db gone')
    expect(store.items).toEqual([])
  })

  it('prepends a recorded export so it is visible without a reload', async () => {
    vi.spyOn(repo, 'listInvoiceExports').mockResolvedValue([])
    vi.spyOn(repo, 'createInvoiceExport').mockResolvedValue(row())
    const store = useInvoiceExportsStore()
    await store.load()
    const created = await store.record({
      clientId: 'c1',
      month: '2026-09',
      provider: 'lexware',
      externalId: 'inv-1',
      totalCents: 1000,
      currency: 'EUR',
    })
    expect(created.externalId).toBe('inv-1')
    expect(store.items).toHaveLength(1)
  })

  it('rethrows a failed record so the caller does not report success', async () => {
    vi.spyOn(repo, 'listInvoiceExports').mockResolvedValue([])
    vi.spyOn(repo, 'createInvoiceExport').mockRejectedValue(new Error('write failed'))
    const store = useInvoiceExportsStore()
    await store.load()
    await expect(
      store.record({
        clientId: 'c1',
        month: '2026-09',
        provider: 'lexware',
        externalId: 'inv-1',
        totalCents: 1000,
        currency: 'EUR',
      }),
    ).rejects.toThrow('write failed')
    expect(store.items).toEqual([])
  })

  it('finds the newest export for a client-month, and null for an unbilled one', async () => {
    vi.spyOn(repo, 'listInvoiceExports').mockResolvedValue([
      row({ id: 'e2', externalId: 'inv-2', createdAt: '2026-10-01T09:00:00.000Z' }),
      row({ id: 'e1', externalId: 'inv-1', createdAt: '2026-09-30T10:00:00.000Z' }),
    ])
    const store = useInvoiceExportsStore()
    await store.load()
    expect(store.latestFor('c1', '2026-09')?.externalId).toBe('inv-2')
    expect(store.latestFor('c1', '2026-08')).toBeNull()
    expect(store.latestFor('other', '2026-09')).toBeNull()
  })
})
