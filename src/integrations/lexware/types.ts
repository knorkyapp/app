import { z } from 'zod'
import type { TaxType } from '@/domain/types'

/**
 * Why a Lexware call failed, as something the UI can branch on. Classified by
 * status code; the body is never shown raw, only the field-and-reason lines
 * `readIssues` takes from it.
 */
export type LexwareErrorKind =
  | 'notConfigured'
  | 'unauthorized'
  | 'badRequest'
  | 'notFound'
  | 'notAllowed'
  | 'rateLimited'
  | 'server'
  | 'network'
  /**
   * Lexware answered 2xx and then the body could not be read or did not look
   * the way we expected. Deliberately not an ordinary failure: the call went
   * through, so whatever it was asked to do has happened. For a create that
   * means the resource exists and must not be created a second time.
   */
  | 'createdUnverifiable'

export class LexwareApiError extends Error {
  readonly kind: LexwareErrorKind
  readonly status: number | null
  /** What Lexware said is wrong, as "field: reason" lines; often empty. */
  readonly issues: string[]
  constructor(
    kind: LexwareErrorKind,
    message: string,
    status: number | null = null,
    issues: string[] = [],
  ) {
    super(issues.length ? `${message}: ${issues.join('; ')}` : message)
    this.name = 'LexwareApiError'
    this.kind = kind
    this.status = status
    this.issues = issues
  }
}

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
