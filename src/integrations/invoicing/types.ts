import type { TaxType } from '@/domain/types'
import type { TokenCheck } from '@/integrations/issues/types'
import type { Transport } from '@/integrations/transport'
import type { TaxRequirement } from '@/integrations/lexware/profile'

/** The invoicing tools a month can be sent to; stored in `invoice_exports.provider`. */
export type ProviderId = 'lexware' | 'sevdesk' | 'easybill'

/**
 * Why a call to an invoicing tool failed, as something the UI can branch on.
 * Classified by status code; the body is never shown raw, only the issue lines
 * the provider's `readIssues` takes from it.
 */
export type InvoiceErrorKind =
  | 'notConfigured'
  | 'unauthorized'
  | 'badRequest'
  | 'notFound'
  | 'notAllowed'
  | 'rateLimited'
  | 'server'
  | 'network'
  /**
   * The tool answered 2xx and then the body could not be read or did not look
   * the way we expected. Deliberately not an ordinary failure: the call went
   * through, so whatever it was asked to do has happened. For a create that
   * means the resource exists and must not be created a second time.
   */
  | 'createdUnverifiable'

export class InvoiceApiError extends Error {
  readonly kind: InvoiceErrorKind
  readonly status: number | null
  /** What the tool said is wrong, as "field: reason" lines; often empty. */
  readonly issues: string[]
  constructor(
    kind: InvoiceErrorKind,
    message: string,
    status: number | null = null,
    issues: string[] = [],
  ) {
    super(issues.length ? `${message}: ${issues.join('; ')}` : message)
    this.name = 'InvoiceApiError'
    this.kind = kind
    this.status = status
    this.issues = issues
  }
}

/** One task's hours on the invoice. */
export interface InvoiceLine {
  name: string
  /** Set when the name is an issue id: the task's title then describes it. */
  description?: string
  /** Rounded to two decimals; never 0 (such lines are left out). */
  hours: number
  /** Per hour: net, or gross when the draft's tax type is gross. */
  unitPriceCents: number
}

/** One month of one client's time, before any tool's request shape. */
export interface InvoiceDraft {
  /** The client's contact in the tool the draft goes to. */
  contactId: string
  /** "YYYY-MM-DD", local calendar. */
  invoiceDate: string
  /** The service period, "YYYY-MM-DD": the month the hours were tracked in. */
  serviceStart: string
  serviceEnd: string
  title: string
  introduction: string
  unitName: string
  currency: string
  taxType: TaxType
  /** 0 for a vat-free client, whatever its rate field says. */
  taxRatePercentage: number
  lines: InvoiceLine[]
}

/** A customer in the tool, flattened to what the picker shows. */
export interface ContactMatch {
  id: string
  label: string
  customerNumber: string | null
}

/** The client field that holds this tool's contact. */
export type ContactField = 'lexwareContactId' | 'sevdeskContactId' | 'easybillCustomerId'

/** One invoicing tool. Desktop only: the token lives in the OS keychain. */
export interface InvoiceProvider {
  id: ProviderId
  /** The brand, never translated. */
  name: string
  /** The keychain account the token is stored under. */
  account: string
  /** Where the user makes a token. */
  tokenUrl: string
  contactField: ContactField
  /** Lexware Office takes euros only. */
  currencies: 'EUR' | 'any'
  verifyToken(token: string, transport?: Transport): Promise<TokenCheck>
  searchContacts(term: string): Promise<ContactMatch[]>
  /** Never finalized: the user reviews and sends it in the tool. */
  createDraft(draft: InvoiceDraft): Promise<{ id: string }>
  /** `deleted` only on the tool's own "not found"; anything else that fails is `unknown`. */
  status(id: string): Promise<'exists' | 'deleted' | 'unknown'>
  invoiceUrl(id: string): string
  /** A tax type the account forces, when the tool can tell. */
  taxRequirement?(): Promise<TaxRequirement | null>
}
