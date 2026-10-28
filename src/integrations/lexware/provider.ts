import type { InvoiceDraft, InvoiceProvider } from '@/integrations/invoicing/types'
import { dayIso, monthEndIso, monthStartIso } from '@/utils/report/toInvoiceDraft'
import { LEXWARE_ACCOUNT, LEXWARE_TOKEN_URL, verifyToken } from './client'
import { searchContacts } from './contacts'
import { createDraftInvoice, invoiceStatus, invoiceUrl } from './invoices'
import { fetchTaxRequirement } from './profile'
import type { LexwareInvoiceDraft, LexwareLineItem } from './types'

/** The draft as Lexware Office's `POST /v1/invoices` takes it. */
export function toLexwareDraft(draft: InvoiceDraft): LexwareInvoiceDraft {
  const { currency, taxType, taxRatePercentage } = draft
  const lineItems = draft.lines.map((line): LexwareLineItem => {
    const amount = Math.round(line.unitPriceCents) / 100
    const item: LexwareLineItem = {
      type: 'custom',
      name: line.name,
      quantity: line.hours,
      unitName: draft.unitName,
      // Exactly one amount field, chosen by the tax type: net (and vatfree)
      // lead with net, gross leads with gross. The API computes the other side.
      unitPrice:
        taxType === 'gross'
          ? { currency, grossAmount: amount, taxRatePercentage }
          : { currency, netAmount: amount, taxRatePercentage },
    }
    // no description rather than '': an empty one prints a blank line
    if (line.description) item.description = line.description
    return item
  })
  const monthKey = draft.serviceStart.slice(0, 7)
  return {
    voucherDate: dayIso(draft.invoiceDate),
    address: { contactId: draft.contactId },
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
    title: draft.title,
    introduction: draft.introduction,
  }
}

export const lexwareProvider: InvoiceProvider = {
  id: 'lexware',
  name: 'Lexware Office',
  account: LEXWARE_ACCOUNT,
  tokenUrl: LEXWARE_TOKEN_URL,
  contactField: 'lexwareContactId',
  currencies: 'EUR',
  verifyToken,
  searchContacts: (term) => searchContacts(term),
  createDraft: async (draft) => ({ id: (await createDraftInvoice(toLexwareDraft(draft))).id }),
  status: (id) => invoiceStatus(id),
  invoiceUrl,
  taxRequirement: () => fetchTaxRequirement(),
}
