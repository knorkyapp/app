import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { InvoiceExport, NewInvoiceExport } from '@/storage/Repository'

/**
 * What has already been billed. Read-only in practice: a record is written once,
 * after Lexware has accepted an invoice, and never edited. An invoice deleted
 * in Lexware later keeps its record; the export screen asks Lexware. It exists so the
 * export screen can say "you already invoiced this month" instead of silently
 * producing a second draft.
 */
export const useInvoiceExportsStore = defineStore('invoiceExports', () => {
  const items = ref<InvoiceExport[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  async function load() {
    loading.value = true
    error.value = null
    try {
      const repo = await getRepository()
      items.value = await repo.listInvoiceExports()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  /**
   * Rethrows on failure rather than parking the message in `error`. The caller
   * is a send that has already reached Lexware; it must not report success
   * because a local write failed.
   */
  async function record(input: NewInvoiceExport): Promise<InvoiceExport> {
    const repo = await getRepository()
    const created = await repo.createInvoiceExport(input)
    items.value = [created, ...items.value]
    return created
  }

  /** The newest export for this client-month, or null when it is unbilled. */
  function latestFor(clientId: string, month: string): InvoiceExport | null {
    let newest: InvoiceExport | null = null
    for (const item of items.value) {
      if (item.clientId !== clientId || item.month !== month) continue
      if (newest === null || item.createdAt > newest.createdAt) newest = item
    }
    return newest
  }

  /** Every export for this client-month, newest first. */
  function allFor(clientId: string, month: string): InvoiceExport[] {
    return items.value
      .filter((item) => item.clientId === clientId && item.month === month)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  return { items, loading, error, load, record, latestFor, allFor }
})
