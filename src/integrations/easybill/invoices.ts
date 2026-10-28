import { z } from 'zod'
import { providerRequest, type ApiDeps } from '@/integrations/invoicing/http'
import { InvoiceApiError, type InvoiceDraft } from '@/integrations/invoicing/types'
import { EASYBILL_API } from './api'

const createdSchema = z.object({ id: z.coerce.string() })

/**
 * A draft document: easybill keeps it a draft until `/documents/{id}/done`,
 * which this app never calls. Prices are in cents.
 */
export async function createEasybillDraft(
  draft: InvoiceDraft,
  deps: ApiDeps = {},
): Promise<{ id: string }> {
  const gross = draft.taxType === 'gross'
  const body = {
    type: 'INVOICE',
    customer_id: Number(draft.contactId),
    title: draft.title,
    text_prefix: draft.introduction,
    document_date: draft.invoiceDate,
    currency: draft.currency,
    calc_vat_from: gross ? 1 : 0,
    vat_option: draft.taxType === 'vatfree' ? 'smallBusiness' : null,
    // the time of supply a German invoice must state: the month the hours
    // were tracked in (without it easybill prints "the invoice date")
    service_date: { type: 'SERVICE', date_from: draft.serviceStart, date_to: draft.serviceEnd },
    items: draft.lines.map((line) => {
      // an issue id goes in the article number, the task describes it
      const item: Record<string, unknown> = { type: 'POSITION' }
      if (line.description) item.number = line.name
      item.description = line.description ?? line.name
      item.quantity = line.hours
      item.unit = draft.unitName
      item[gross ? 'single_price_gross' : 'single_price_net'] = line.unitPriceCents
      item.vat_percent = draft.taxRatePercentage
      return item
    }),
  }
  const answer = await providerRequest(EASYBILL_API, '/documents', { method: 'POST', body }, deps)
  const parsed = createdSchema.safeParse(answer)
  if (!parsed.success) {
    // easybill answered 2xx: the draft exists. Reporting a failure would
    // invite a second send.
    throw new InvoiceApiError(
      'createdUnverifiable',
      'easybill created the invoice but the answer could not be read',
    )
  }
  return { id: parsed.data.id }
}

/** `deleted` only on easybill's own "not found"; anything else is `unknown`. */
export async function easybillInvoiceStatus(
  id: string,
  deps: ApiDeps = {},
): Promise<'exists' | 'deleted' | 'unknown'> {
  try {
    await providerRequest(
      EASYBILL_API,
      `/documents/${encodeURIComponent(id)}`,
      { method: 'GET' },
      deps,
    )
    return 'exists'
  } catch (err) {
    return err instanceof InvoiceApiError && err.kind === 'notFound' ? 'deleted' : 'unknown'
  }
}
