import { z } from 'zod'
import type { TaxType } from '@/domain/types'

/** A Lexware customer, flattened to what the picker shows. */
export interface LexwareContact {
  id: string
  label: string
  customerNumber: string | null
}

/**
 * Exactly one of `netAmount` / `grossAmount` is set, chosen by the voucher's
 * tax type: net (and vatfree) lead with net, gross leads with gross. The API
 * computes the other side itself.
 */
export interface LexwareUnitPrice {
  currency: string
  netAmount?: number
  grossAmount?: number
  taxRatePercentage: number
}

export interface LexwareLineItem {
  type: 'custom'
  name: string
  description?: string
  quantity: number
  unitName: string
  unitPrice: LexwareUnitPrice
}

export interface LexwareInvoiceDraft {
  voucherDate: string
  address: { contactId: string }
  lineItems: LexwareLineItem[]
  /** Currency only — Lexware computes the total, and sending ours would invite
   *  the two to disagree on paper. */
  totalPrice: { currency: string }
  taxConditions: { taxType: TaxType }
  /** Required by Lexware, and on a German invoice by law: when the work was
   *  done. For billed hours, the month they were tracked in. */
  shippingConditions: {
    shippingType: 'serviceperiod'
    shippingDate: string
    shippingEndDate: string
  }
  title: string
  introduction: string
}

export interface LexwareCreatedInvoice {
  id: string
  /** Not read anywhere — see `createdInvoiceSchema`. */
  resourceUri?: string
}

/** Contacts come back as a Spring page. Only `content` is read. */
export const contactPageSchema = z.object({
  content: z.array(
    z.object({
      id: z.string().min(1),
      company: z.object({ name: z.string().optional() }).optional(),
      person: z
        .object({ firstName: z.string().optional(), lastName: z.string().optional() })
        .optional(),
      roles: z
        .object({ customer: z.object({ number: z.number().optional() }).optional() })
        .optional(),
    }),
  ),
})

/**
 * `id` is required because the permalink is built from it; `resourceUri` is
 * optional because nothing reads it. This parse runs *after* Lexware has
 * already accepted the invoice, so every required field here is a field whose
 * absence turns a created invoice into a reported failure — and a reported
 * failure invites a second send. Only require what would actually be missed.
 */
export const createdInvoiceSchema = z.object({
  id: z.string().min(1),
  resourceUri: z.string().min(1).optional(),
})
