import { LEXWARE_APP_BASE, lexwareRequest, type LexwareDeps } from './client'
import {
  createdInvoiceSchema,
  LexwareApiError,
  type LexwareCreatedInvoice,
  type LexwareInvoiceDraft,
} from './types'

/**
 * Create a draft. Deliberately no `?finalize=true`: a finalised invoice gets a
 * number immediately and can no longer be edited freely, and this app is not
 * the place to make that irreversible.
 */
export async function createDraftInvoice(
  draft: LexwareInvoiceDraft,
  deps: LexwareDeps = {},
): Promise<LexwareCreatedInvoice> {
  const body = await lexwareRequest('/v1/invoices', { method: 'POST', body: draft }, deps)
  const parsed = createdInvoiceSchema.safeParse(body)
  if (!parsed.success) {
    // Everything up to here already succeeded: Lexware answered 2xx, so the
    // draft exists. A shape we do not recognise is our problem, not a failed
    // send — reporting it as one would offer a retry that creates a second
    // real invoice. No id is invented; not knowing which invoice was created
    // is exactly what this says.
    throw new LexwareApiError(
      'createdUnverifiable',
      `Lexware created the invoice but the response could not be read: ${parsed.error.message}`,
    )
  }
  return parsed.data
}

/**
 * Where a human opens the invoice. The response's `resourceUri` points at the
 * API, which renders as JSON (or a 401) in a browser — this is the web app.
 */
export function invoiceUrl(id: string): string {
  return `${LEXWARE_APP_BASE}/permalink/invoices/view/${id}`
}
