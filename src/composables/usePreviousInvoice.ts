import { ref } from 'vue'
import type { InvoiceExport } from '@/storage/Repository'
import { providerFor } from '@/integrations/invoicing/registry'
import type { ProviderId } from '@/integrations/invoicing/types'

/**
 * The invoice already sent for a client-month, as far as Lexware still has
 * it. The app's own record outlives an invoice deleted in Lexware, so each
 * record is checked there, newest first: a deleted one is skipped, and the
 * first one that exists — or that Lexware cannot answer for — is the one.
 */
export function usePreviousInvoice() {
  const previous = ref<InvoiceExport | null>(null)
  /** When the newest record's invoice was deleted in Lexware and none is left. */
  const deletedOn = ref<string | null>(null)

  /** `tokens`: the tools with a token, the only ones that can be asked. */
  async function check(records: InvoiceExport[], tokens: ReadonlySet<ProviderId>): Promise<void> {
    previous.value = null
    deletedOn.value = null
    for (const record of records) {
      // without a key nothing can be checked: the record stands
      const id = record.provider as ProviderId
      const status = tokens.has(id) ? await providerFor(id).status(record.externalId) : 'unknown'
      if (status !== 'deleted') {
        previous.value = record
        return
      }
      deletedOn.value ??= record.createdAt.slice(0, 10)
    }
  }

  return { previous, deletedOn, check }
}
